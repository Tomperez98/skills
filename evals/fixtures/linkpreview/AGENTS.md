# linkpreview

A small workspace HTTP API. Run the tests with `node --test` (Node 20+, built-ins only). Routes live in the `routes` array in `src/routes.mjs`; `createApp()` returns an unstarted `http.Server`. The caller is identified by the `x-user` header.
