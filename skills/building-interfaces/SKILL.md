---
name: building-interfaces
description: Applies framework-agnostic rules for user interfaces - UI states, async data and timeouts, accessibility (WCAG), keyboard and focus, forms, responsive layout, design-system use, and front-end performance (Core Web Vitals, images, bundles). Use when building or changing pages, screens, components, forms, dialogs, or layouts in any web or app UI framework, when meeting accessibility requirements, or when a UI is slow to load or respond.
---

# Building interfaces

Framework-agnostic rules: translate them to the project's stack, and let repo conventions and its design system decide mechanics. The writing-code rules still apply to the code underneath. An active workflow skill owns the steps; apply these rules inside each. On conflict over UI advice these rules win; say so when you override one.

**One rule: design every state, let every user operate it, and make it fast on a slow phone.**

## States
- Render every state the data can be in: loading, empty, error (with a way to retry), partial, success, and no permission. Model them as one closed union, not several booleans.
- Roll back an optimistic update and tell the user when its request fails.
- Every wait ends. Each request has a timeout, and failure shows an error with a retry, never an endless spinner.
- A failed refresh keeps the data already shown, marked stale, with a retry. Replace it with an error only when there is nothing to show.
- A submit in flight is disabled or deduplicated, so a double click sends one request.
- Keep shareable view state (filters, sort, page, selected tab) in the URL, and restore scroll position when navigating back.
- Test with awkward content: a long name, a translated label, a missing image, a zero count.

## Accessibility (WCAG AA baseline)
- Use native elements for their job: `button` for actions, `a` for navigation, a `label` tied to each input. Use ARIA only when no native element fits.
- Everything that responds to a pointer works from the keyboard, in a logical tab order, with a visible focus indicator.
- Every control has an accessible name; icon-only buttons get a label. Meaningful images get alt text, and decorative ones get empty alt.
- Text contrast is at least 4.5:1, or 3:1 for large text and control boundaries. Never convey state by color alone.
- Opening a dialog moves focus into it and keeps it there. Escape closes it, and closing returns focus to the control that opened it.
- Announce results that appear away from focus (toasts, async errors) through a live region.
- Nothing depends on hover alone: whatever appears on hover also appears on keyboard focus and works on touch.
- Use landmarks and a heading outline with no skipped levels. Respect the reduced-motion preference.
- Check with an automated checker and a keyboard-only pass. Automated tools find only part of the problems.

## Design, layout, and interaction
- Use the project's design tokens and components for color, spacing, type, and radius. No raw hex values or one-off pixel sizes; when a token is missing, add it to the system.
- Match the existing visual language and identity. Don't introduce a new look (a new palette, gradients, novel components) unless asked.
- Make the hierarchy clear: headings, type scale, spacing, and color show what matters and what to do next. Keep color meaningful, and let borders, shadows, and icons earn their place.
- Group related content by proximity and alignment, separate unrelated concerns with space, and reveal detail only when needed. Keep primary content scannable without wasting space.
- Structure screens around the user's domain and goals, not generic pages, forms, and tables. Choose the representation that fits the work: an entity workspace, workflow timeline, portfolio, document explorer, calendar, or activity view.
- Make the main entity a persistent workspace that brings its status, related records, upcoming obligations, and recent activity together, so its situation is clear without opening several pages. Show relationships through navigation, breadcrumbs, and links between records.
- Make the home view answer what needs attention and what can be done about it: group work by urgency and state, give each item its action, and show live counts only where they signal pending work.
- Let users inspect and act on a record in place, beside the list or workspace, without losing their position, filters, or selection.
- For work with stages, show the stages, dependencies, blockers, owner, and next step, with completed and missing items explicit.
- Match density to the task: compact for scanning and comparing, spacious for focused input. Pair distinctive editorial headings with functional UI text, prefer continuous surfaces and subtle separators over nested bordered cards, and use restrained semantic status colors paired with text.
- Put controls next to the data they change, and let navigation recede when the content needs the room.
- Keep workspace context visible and switchable; make the current location clear through navigation and breadcrumbs that reflect real relationships.
- Keep similar actions consistent, and preserve selection and scroll position when returning.
- Give every action immediate feedback, keep slow work responsive, and make common tasks take few steps.
- Make real entities searchable from anywhere and give frequent actions keyboard shortcuts.
- Prevent mistakes where possible, make destructive consequences clear, and let users undo or confirm without losing their work.
- Use the user's vocabulary in labels and messages.
- Animate only to explain a change, keep transitions short, and let input interrupt them.
- Check every layout at 320, 768, 1024, and 1440 px wide and at 200% zoom, with no horizontal scroll at 320 px. Touch targets are at least 24 by 24 CSS px.

## Load when the task matches
Read the whole file before starting that part of the task:
- Forms, validation messages, multi-step input → [reference/forms.md](reference/forms.md)
- Load time, responsiveness, layout shift, images, bundle size → [reference/web-performance.md](reference/web-performance.md)

## Before finishing
Review the change against this list. Fix each miss and re-check until the list is clean:
- [ ] Every data state renders, including empty, error with retry, and no permission, and every request has a timeout.
- [ ] Every interaction works from the keyboard and without hover, with visible focus and an accessible name.
- [ ] Contrast meets AA, and no state relies on color alone.
- [ ] Only design tokens and existing components are used, and the layout holds at 320 px and 200% zoom.
- [ ] Hierarchy, spacing, and grouping show what matters and what to do next, with controls next to the data they change.
- [ ] Screens fit the domain task, surface status, relationships, and next actions, and allow in-place work without losing context.
- [ ] Actions give immediate feedback, mistakes can be undone or confirmed, and navigation preserves context.
- [ ] Each reference file the task matched was read and applied.
