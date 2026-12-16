# Forms

Part of building-interfaces: the rules in [SKILL.md](../SKILL.md) apply.

- Validate in the form for speed and on the server for truth. The server's answer wins, and its errors map back to fields.
- Show each error beside its field, in text, saying how to fix it ("Use 8 or more characters"). Link it with `aria-invalid` and `aria-describedby`; on submit, move focus to the first invalid field, or to a summary that links to each one.
- Validate a field on blur or submit, not on every keystroke; clear its error as soon as the value becomes valid.
- Use the input type, `inputmode`, `autocomplete` token and label that match the data, so browsers and password managers can fill it. Use 16 px input text on touch so mobile browsers do not zoom.
- Never discard what the user typed: on an error, keep every value and keep retry available. Warn before leaving a form with unsaved changes.
- A submit in flight is disabled or deduplicated so a double click sends one request; every wait ends with a result, an error or a retry.
- A multi-step form shows where the user is and how many steps remain, and keeps earlier answers when they go back. Use `…` for progress labels ("Guardando…").
