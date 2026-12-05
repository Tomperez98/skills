//! Runs the same `RegisterServer` the model checks, on a real UDP socket.
//! Here ids are socket addresses, so peers and addresses come from
//! configuration, never from model-only helpers like `model_peers`.

use register_model::RegisterServer;
use stateright::actor::{Id, spawn};
use std::net::{Ipv4Addr, SocketAddrV4};

fn main() {
    let port: u16 = std::env::var("REGISTER_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);
    let id = Id::from(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
    spawn(
        serde_json::to_vec,
        |bytes| serde_json::from_slice(bytes),
        serde_json::to_vec,
        |bytes| serde_json::from_slice(bytes),
        vec![(id, RegisterServer { dedup: true })],
    )
    .expect("actor thread panicked");
}
