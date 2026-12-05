# Notice

This skill's text is original. Its API facts, behaviors, and examples come from [stateright/stateright](https://github.com/stateright/stateright) at commit `ab8c8be9341505e0f71edbe5dd88ed275bd976a4` (crate version 0.31.0) and the book [Building Distributed Systems With Stateright](https://github.com/stateright/stateright.github.io). `assets/starter/` adapts the single-copy register pattern from `examples/single-copy-register.rs` and the book's "Taming the Network" chapter. `assets/starter/network.rs` is original.

Each behavior listed under "Where Stateright surprises you" in [SKILL.md](SKILL.md), and each number quoted in the reference files, was confirmed by running against 0.31.0: symmetry ignored by BFS, timeouts ignored by a single-threaded checker, stopped runs passing `assert_properties`, `target_max_depth` checking paths of at most n-2 actions, the default duplicating network, ignored messages staying on the network, and the starter's state counts.

To update for a new release:
1. Read `CHANGES.md` upstream for changes to `Actor`, `ActorModel`, `CheckerBuilder`, and the checkers.
2. Build `assets/starter/` against the new version (`lib.rs` and `main.rs` under `src/`, `network.rs` under `tests/`). Run `cargo test --release` and update the pinned state counts if the change explains them.
3. Re-run small experiments for each behavior in the list above, and drop any that the release fixed.
4. Update the version and commit here, and in `reference/quickref.md`.

## License

```text
MIT License

Copyright (c) 2018 Jonathan Nadal and other Stateright contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
