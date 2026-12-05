//! Tests the starter's `RegisterServer` running on real UDP sockets, judged by
//! the same `LinearizabilityTester` the model checker uses. These sample real
//! executions; the exhaustive check is in `src/lib.rs`.

use register_model::{ModelCfg, Msg, RegisterServer, Value};
use stateright::actor::register::RegisterMsg::*;
use stateright::actor::{ActorModelAction, Id, Network, spawn};
use stateright::semantics::register::{Register, RegisterOp, RegisterRet};
use stateright::semantics::{ConsistencyTester, LinearizabilityTester};
use stateright::{Checker, Model};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

type History = LinearizabilityTester<Id, Register<Value>>;

const REPLY_TIMEOUT: Duration = Duration::from_millis(200);
const MAX_ATTEMPTS: usize = 25; // ~5 s per request before the test fails loudly
const WATCHDOG: Duration = Duration::from_secs(60);

/// Ends the whole test process if anything hangs, so no test outlives its run.
fn watchdog() {
    static START: Once = Once::new();
    START.call_once(|| {
        std::thread::spawn(|| {
            std::thread::sleep(WATCHDOG);
            eprintln!("network tests exceeded {WATCHDOG:?}; exiting");
            std::process::exit(2);
        });
    });
}

fn localhost(port: u16) -> SocketAddrV4 {
    SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)
}

/// Picks a free port. Another process could take it before `spawn` binds it;
/// the server thread then panics and requests time out with a clear failure.
fn free_port() -> u16 {
    UdpSocket::bind(localhost(0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Starts one server with the production entry point. `spawn` blocks forever,
/// so it runs on a detached thread that ends with the test process.
fn start_server(server: RegisterServer) -> SocketAddrV4 {
    let addr = localhost(free_port());
    std::thread::spawn(move || {
        spawn(
            serde_json::to_vec,
            |bytes| serde_json::from_slice(bytes),
            serde_json::to_vec,
            |bytes| serde_json::from_slice(bytes),
            vec![(Id::from(addr), server)],
        )
    });
    std::thread::sleep(Duration::from_millis(50)); // let the socket bind
    addr
}

/// Faults between one client and the server. Each client gets its own proxy
/// socket, so the server still sees one distinct sender per client.
#[derive(Clone, Copy)]
enum Fault {
    None,
    /// After forwarding each request, resend the previous request: a late duplicate.
    ReplayPrevious,
}

fn start_proxy(server: SocketAddrV4, fault: Fault) -> SocketAddrV4 {
    let socket = UdpSocket::bind(localhost(0)).unwrap();
    let addr = match socket.local_addr().unwrap() {
        SocketAddr::V4(a) => a,
        SocketAddr::V6(_) => unreachable!("bound to IPv4"),
    };
    std::thread::spawn(move || {
        let mut client: Option<SocketAddr> = None;
        let mut previous: Option<Vec<u8>> = None;
        let mut buf = [0u8; 65_535];
        loop {
            let (len, from) = socket.recv_from(&mut buf).unwrap();
            let bytes = buf[..len].to_vec();
            if from == SocketAddr::V4(server) {
                if let Some(c) = client {
                    socket.send_to(&bytes, c).unwrap();
                }
                continue;
            }
            client = Some(from);
            socket.send_to(&bytes, server).unwrap();
            if let (Fault::ReplayPrevious, Some(old)) = (fault, previous.replace(bytes)) {
                socket.send_to(&old, server).unwrap();
            }
        }
    });
    addr
}

/// Sends one request and waits for the reply with the same request id,
/// retrying the identical bytes on timeout. Stale or duplicate replies are skipped.
fn call(socket: &UdpSocket, target: SocketAddrV4, req: &Msg) -> Msg {
    let want = match req {
        Put(id, _) | Get(id) => *id,
        _ => unreachable!("clients only send Put and Get"),
    };
    let bytes = serde_json::to_vec(req).unwrap();
    let mut buf = [0u8; 65_535];
    for _ in 0..MAX_ATTEMPTS {
        socket.send_to(&bytes, target).unwrap();
        while let Ok(len) = socket.recv(&mut buf) {
            let reply: Msg = serde_json::from_slice(&buf[..len]).unwrap();
            if matches!(reply, PutOk(id) | GetOk(id, _) if id == want) {
                return reply;
            }
        }
    }
    panic!("no reply to {req:?} after {MAX_ATTEMPTS} attempts");
}

/// Runs concurrent clients (writes, then a read) and returns the recorded history.
fn run_clients(server: SocketAddrV4, clients: usize, puts: usize, fault: Fault) -> History {
    let history = Arc::new(Mutex::new(History::new(Register(Value::default()))));
    let threads: Vec<_> = (0..clients)
        .map(|c| {
            let history = Arc::clone(&history);
            let target = start_proxy(server, fault);
            std::thread::spawn(move || {
                let socket = UdpSocket::bind(localhost(0)).unwrap();
                socket.set_read_timeout(Some(REPLY_TIMEOUT)).unwrap();
                let me = Id::from(match socket.local_addr().unwrap() {
                    SocketAddr::V4(a) => a,
                    SocketAddr::V6(_) => unreachable!("bound to IPv4"),
                });
                for op in 0..=puts {
                    let req_id = (op + 1) as u64;
                    // Record the invocation before sending and the return after
                    // receiving: the recorded interval contains the real one.
                    let (req, invoke) = if op < puts {
                        let value = (b'A' + (c * puts + op) as u8) as char;
                        (Put(req_id, value), RegisterOp::Write(value))
                    } else {
                        (Get(req_id), RegisterOp::Read)
                    };
                    history.lock().unwrap().on_invoke(me, invoke).unwrap();
                    let ret = match call(&socket, target, &req) {
                        PutOk(_) => RegisterRet::WriteOk,
                        GetOk(_, v) => RegisterRet::ReadOk(v),
                        other => panic!("unexpected reply {other:?}"),
                    };
                    history.lock().unwrap().on_return(me, ret).unwrap();
                }
            })
        })
        .collect();
    for t in threads {
        t.join().expect("client thread panicked");
    }
    Arc::try_unwrap(history).unwrap().into_inner().unwrap()
}

#[test]
fn real_network_history_is_linearizable() {
    watchdog();
    let server = start_server(RegisterServer { dedup: true });
    for round in 0..20 {
        let fault = if round % 2 == 0 {
            Fault::None
        } else {
            Fault::ReplayPrevious
        };
        let history = run_clients(server, 3, 2, fault);
        assert!(
            history.serialized_history().is_some(),
            "round {round}: not linearizable: {history:?}"
        );
    }
}

#[test]
fn real_network_mutant_is_caught() {
    watchdog();
    let server = start_server(RegisterServer { dedup: false });
    let history = run_clients(server, 1, 2, Fault::ReplayPrevious);
    assert!(
        history.serialized_history().is_none(),
        "a late duplicate must break the mutant"
    );
}

#[test]
fn every_message_round_trips_through_the_codec() {
    let samples: Vec<Msg> = vec![
        Put(1, 'A'),
        Get(2),
        PutOk(3),
        GetOk(4, 'Z'),
        GetOk(5, '\u{0}'),
    ];
    for msg in samples {
        let decoded: Msg = serde_json::from_slice(&serde_json::to_vec(&msg).unwrap()).unwrap();
        assert_eq!(decoded, msg);
    }
}

#[test]
fn model_counterexample_reproduces_on_the_real_server() {
    watchdog();
    // The checker's shortest counterexample for the mutant.
    let model = ModelCfg {
        client_count: 1,
        put_count: 2,
        dedup: false,
        network: Network::new_unordered_duplicating([]),
    }
    .into_model();
    let path = model
        .checker()
        .spawn_bfs()
        .join()
        .discovery("linearizable")
        .expect("mutant must fail");
    let actions = path.into_actions();

    // What the model says the client read last.
    let expected = actions.iter().rev().find_map(|a| match a {
        ActorModelAction::Deliver {
            msg: GetOk(_, v), ..
        } => Some(*v),
        _ => None,
    });

    // Replay every request the model delivered to the server (actor 0), in order.
    let server = start_server(RegisterServer { dedup: false });
    let socket = UdpSocket::bind(localhost(0)).unwrap();
    socket.set_read_timeout(Some(REPLY_TIMEOUT)).unwrap();
    let mut last_read = None;
    for action in &actions {
        if let ActorModelAction::Deliver { dst, msg, .. } = action
            && *dst == Id::from(0)
            && let GetOk(_, v) = call(&socket, server, msg)
        {
            last_read = Some(v);
        }
    }
    assert_eq!(
        last_read, expected,
        "real server diverged from the model's counterexample"
    );
}
