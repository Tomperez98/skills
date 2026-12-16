---
name: building-interfaces
description: Applies framework-agnostic rules for user interfaces - UI states, async data and timeouts, accessibility (WCAG), keyboard and focus, forms, responsive layout, design-system use, brand consistency, copy, motion, and front-end performance (Core Web Vitals, images, bundles). Use when building or changing pages, screens, components, forms, dialogs, or layouts in any web or app UI framework, when meeting accessibility requirements, or when a UI is slow to load or respond.
---

# Building interfaces

Framework-agnostic rules: translate them to the project's stack, and let repo conventions and its design system decide mechanics. The writing-code rules still apply to the code underneath. An active workflow skill owns the steps; apply these rules inside each. On conflict over UI advice these rules win; say so when you override one. When a project's design system is stricter (for example opencode/Hex token, layout, action, motion or verification rules), follow the stricter rule and name the difference.

**One rule: design every state, let every user operate it, and make it fast on a slow phone.**

## States
- Render every state the data can be in: loading, empty, error (with a way to retry), partial, success, and no permission. Model them as one closed union or explicit state machine, not several booleans or flags; this applies to components too (dialogs, popovers, menus, focus, controlled/uncontrolled inputs).
- Roll back an optimistic update and tell the user when its request fails. Use optimistic updates only where safe; critical mutations wait for server truth.
- Every wait ends. Each request has a timeout, and failure shows an error with a retry, never an endless spinner.
- A failed refresh keeps the data already shown, marked stale, with a retry. Replace it with an error only when there is nothing to show.
- A submit in flight is disabled or deduplicated, so a double click sends one request.
- Keep shareable view state (filters, sort, page, selected tab, selected entity) in the URL, and restore scroll position and selection when navigating back. Never move scroll position on load.
- Test with awkward content: a long name, a long Spanish or translated label, a long error message, a missing image, and a zero count.
- Put deterministic fixture states on a dev-only gallery/story page that renders the real production components (never visual copies), and keep temporary design knobs out of production builds.

## Accessibility (WCAG AA baseline)
- Use native elements for their job: `button` for actions, `a` for navigation, a `label` tied to each input. Use ARIA only when no native element fits.
- Everything that responds to a pointer works from the keyboard, in a logical tab order, with a visible focus indicator: draw a 2 px focus ring 2 px outside standalone controls (inside split/adjacent controls), at least 3:1 against what it touches; keep it on focusable disabled controls and check `aria-disabled` in handlers.
- Every control has an accessible name; icon-only buttons get a label and a tooltip for universal icons. Meaningful images get alt text, and decorative SVGs get `aria-hidden="true"` or empty alt.
- Text contrast is at least 4.5:1, or 3:1 for large text and control boundaries. Never convey state by color alone: pair status colors with a label or icon, and keep disabled text legible (about 2.5–3:1).
- Opening a dialog moves focus into it and keeps it there. Escape closes it, and closing returns focus to the control that opened it. A control whose popup is open stays in its open look from `aria-expanded="true"`, not hover.
- Announce results that appear away from focus (toasts, async errors, status changes) through a live region.
- Nothing depends on hover alone: whatever appears on hover also appears on keyboard focus and works on touch. On touch, menus become sheets or stay reachable by tap.
- Use landmarks and a heading outline with no skipped levels, and exactly one `h1` per page. Respect the reduced-motion preference; fade or stop instead of moving.
- Type and inputs stay accessible: 16 px inputs on touch so mobile browsers do not zoom; no text under 12 px and no meaningful text under 14 px on phones; 13 px text needs at least a 16 px line height; reserve `line-height: 1` for icons and deliberate display marks; guard against descender clipping in truncated text.
- Touch targets are at least 24×24 CSS px as a floor and at least 44 px on coarse pointers (opencode/Hex rule). Decide touch-vs-pointer behavior and anchoring by input capability, not window width alone.
- Check with an automated checker and a keyboard-only pass. Automated tools find only part of the problems.

## Design, layout, and interaction
- Use tokens by semantic role, never by appearance: `surface`, `text-muted`, `border-subtle`, `action-primary`, `status-success` — not a color name or a lookalike token. No raw hex/rgb values or one-off literals in components; when a role is missing, add it to the token schema, defaults and types before using it. Themes (including light/dark) map the same roles instead of rewriting components; write colors as `light-dark()` pairs or equivalent role mappings.
- Name layout metrics instead of scattering numbers: 4 pt spacing base with allowed steps 2/4/8/12/16/24/32/48; named page edges, gutters, row heights, column widths and dialog widths (`Narrow`/`Medium`/`Wide` presets, never ad-hoc modal sizes). Row heights come from metrics, not hand-typed vertical padding.
- Use a small radius scale with concentric inner radii: `R_inner = R_outer − inset` whenever an inner shape sits closer to a corner, and a consistent corner policy across the app. No ad-hoc radii.
- Use type roles (display, title, body, UI, label, meta, mono) from the scale; never place two styles of the same size beside each other to make hierarchy — step size or color instead. Use tabular numerals for numbers that change in place or stack in columns (money, phones, counts, timestamps); reserve mono for code, paths, commands and IDs. Keep body reading measure around 70 characters.
- One primary/accent action per screen: the thing the person came to do. Danger red is only for destructive or irreversible confirmations; success colors mark ready/live/confirmed states only; states are not actions. Show one to three common actions and put the rest in an overflow menu with the destructive choice last; destructive choices end in "…" and keep a two-step confirmation.
- Make hierarchy clear through headings, type scale, spacing and color; keep color meaningful; let borders, shadows and icons earn their place. Prefer continuous surfaces and subtle hairline separators over nested bordered cards. Match density to the task: compact for scanning and comparing, spacious for focused input; pair distinctive editorial headings on public pages with functional UI text in the app.
- Hover is instant and belongs only to things that are one clickable target (rows, buttons, links, sidebar items); settings rows do not paint hover fills unless the whole row toggles. Selection happens on press, with a selected fill stronger than hover and a clearer label/accent glyph. Preserve selection and scroll position when returning.
- Structure screens around the user's domain and goals, not generic pages, forms, and tables. Choose the representation that fits the work: an entity workspace, workflow timeline, list + detail, calendar, or activity view.
- Make the main entity a persistent workspace that brings its status, related records, upcoming obligations and recent activity together, so its situation is clear without opening several pages. Show relationships through navigation, breadcrumbs and links between records. Let users inspect and act on a record in place, beside the list or workspace, without losing their position, filters, or selection (split list + detail on desktop, deep-linkable URL, full-screen route or sheet on phones).
- Make the home view answer what needs attention and what can be done about it: group work by urgency and state, give each item its action, and show live counts only where they signal pending work.
- For work with stages, show completed, missing, blocked and next steps explicitly, with dependencies, blockers, owner when relevant, and scheduled reasons ("En espera hasta mañana 7:00 a. m. por Ley 2300").
- Put controls next to the data they change, and let navigation recede when the content needs the room. Keep workspace context visible and switchable; make the current location clear through navigation and breadcrumbs that reflect real relationships.
- Keep similar actions consistent; give every action immediate feedback; keep slow work responsive; make common tasks take few steps. Make real entities searchable from anywhere and give frequent actions keyboard shortcuts. Prevent mistakes where possible, make destructive consequences clear, and let users undo or confirm without losing their work. Use the user's vocabulary in labels and messages (say "Pedidos", not internal "Casos").
- Settings group by decision, not data model: a title and optional one-line description with the control at the end, hairline dividers from edge to edge inside cards, rows at least 44 px tall, values with a chevron instead of raw fields where appropriate. When a feature or integration is off, show a setup screen with its own heading and one primary button to turn it on. Keep settings searchable.
- Public and app surfaces share tokens, primitives and voice, but may intentionally differ in density and display type: roomy and editorial on the landing, dense and functional in the app. Name every intentional difference and its reason instead of letting surfaces drift.
- Responsive: review screenshots at 1440 and 390 px (canonical opencode/Hex gates) and check 320, 768, 1024 px and 200% zoom without horizontal scroll at 320 px. Center wide screens and cap their max width; build on named columns/gutters/edges; switch layouts by container width where a sidebar or rail narrows a column. Touch targets at least 44 px on coarse pointers; ensure hover-revealed actions are also reachable by tap and keyboard. Reserve space for state changes so switching tabs or form states never shifts the layout.
- Let navigation recede when content needs room, keep primary content scannable without wasting space, and reveal detail only when needed. Group related content by proximity and alignment, and separate unrelated concerns with space.
- Motion explains a change, stays short and is interruptible by input. Animate only transform and opacity (composite-only), never layout. Ease color changes around 150 ms, move with ease-out, keep press scale subtle (about 0.985). Honor `prefers-reduced-motion` by fading or stopping, and pause offscreen or background animations.

## Copy
- Write in the user's language and vocabulary, sentence case for labels, buttons and titles. Use one product name consistently ("Richy", "Hex") everywhere.
- Use the single character "…" for both progress ("Saving…") and further choices ("Choose a file…"). A row description is one phrase with no closing period; two sentences keep their periods. Keep one direct line per control: no intro paragraphs above cards, repeated field labels, state words beside switches, or warnings beside a two-step confirmation.
- Write statements, not rhetorical questions. Use no colons in headings, leads, body, buttons, captions or alt text unless they are labels, times, URLs or code. Keep only true claims and check numbers against their source; keep prices in one consistent format.
- Error text says what to do to fix it. Announce it beside the field and link it to the input with `aria-invalid` and `aria-describedby`.

## Icons, media and fonts
- Use one shared icon set in `currentColor`, never local copies: 16 px icons with a 1.5 px stroke (12 px with 1.25 px stroke for chevrons and inline links). Icon-only controls are only for universal actions (close, play, theme, copy, prev/next), each with an accessible label and tooltip; place icons by meaning (action verbs lead, disclosure chevrons trail and flip when open, external-link marks trail).
- Show real product footage and screenshots only. Ship no placeholders, stock images or lorem ipsum; hide a media slot until real content exists. Give every video a poster, caption speech, and keep heavy media (video, audio, archives, anything over ~256 KB) out of git.
- Serve only fonts the project owns or that are openly licensed, self-hosted and preloaded with space reserved, never commercial faces; name fonts through tokens or variables, never literal families or local `@font-face` rules in component stylesheets.

## Load when the task matches
Read the whole file before starting that part of the task:
- Forms, validation messages, multi-step input → [reference/forms.md](reference/forms.md)
- Load time, responsiveness, layout shift, images, bundle size → [reference/web-performance.md](reference/web-performance.md)

## Verify
- Render every view you touched from a deterministic fixture scene (no live backend needed) so screenshots are repeatable. Take real screenshots before and after each visual change, check light and dark when the app supports them, review at 1440 and 390 px plus 320/768/1024 px and 200% zoom, and check for zero console errors.
- Put real production components in the gallery/storybook page in every state, including awkward content; never maintain visual copies. Keep dev-only design modes or tuning panels out of production.
- Automate the invariants with cheap guards: raw color/literal scans, font-family checks, dialog-width presets, text-clipping checks, motion invariants and required copy/i18n keys. Each new check must be seen to fail before its fix passes. Run typecheck, lint, build and the project's accessibility/performance checks.
- Record each new design decision as one line in the repo's design doc, and review visual diffs in the same change that caused them.

## Before finishing
Review the change against this list. Fix each miss and re-check until the list is clean:
- [ ] Every data state renders as a closed union/state machine, including empty, error with retry, stale/partial, success and no permission; every request has a timeout; submits dedupe; awkward content holds.
- [ ] Every interaction works from the keyboard and without hover, with a 2 px visible focus ring, accessible name, focus-trapped dialogs that restore focus, and native elements where they fit.
- [ ] Contrast meets AA, status is never color alone, states are not actions, one primary accent per screen, danger only for destructive confirmation.
- [ ] Only semantic tokens, named layout/radius metrics and width presets are used; layouts hold at 320, 768, 1024 and 1440 px and 200% zoom with no horizontal scroll at 320, and screenshots at 1440/390 were reviewed.
- [ ] Hierarchy, spacing and grouping show what matters and what to do next, with controls next to the data they change; settings group by decision.
- [ ] Screens fit the domain task, surface stages/blockers/next steps and relationships, and allow in-place work without losing filters, selection or scroll.
- [ ] Copy follows the voice rules (sentence case, `…`, direct lines, fixes in errors, user vocabulary), values survive errors, and destructive actions can be undone or confirmed.
- [ ] Actions give immediate feedback, motion is composite-only and reduced-motion aware, real media/fonts and the shared icon set are used, and state changes reserve their space (CLS target 0).
- [ ] Each reference file the task matched was read and applied, the real-component gallery/fixture states were updated, and the relevant verification checks were run.
