# Web performance

Part of building-interfaces: the rules in [SKILL.md](../SKILL.md) apply.

- Targets at the 75th percentile of real users: Largest Contentful Paint (LCP) at most 2.5 s, Interaction to Next Paint (INP) at most 200 ms, and Cumulative Layout Shift (CLS) target 0, never above 0.1. Measure on a throttled mid-range phone profile, not a dev laptop.
- Measure before and after each change, the same way each time. Keep only changes that beat run-to-run variance, and record the numbers with the change.
- Every image and embed declares its width and height or aspect ratio, so nothing shifts when it loads. Reserve space for late content (banners, streaming data, fonts) and make skeletons match the final layout.
- Self-host openly licensed fonts, preload the ones used above the fold, use `font-display: swap` or equivalent, and reserve their line boxes so font load causes no shift. Never load commercial font faces or external font hosts.
- The image behind the largest paint loads with high priority, never lazily. Images below the fold load lazily. Serve each image at its displayed size in a modern format.
- Know what JavaScript each route ships. Split code by route, load heavy, rarely used features on demand, and render pages that need no interactivity without hydrating them.
- Keep main-thread work short: break up long tasks, debounce expensive input handlers, and virtualize long lists.
- Fetch the data a view needs in parallel, not as a waterfall of dependent requests.
- Never move scroll position on load, and reserve space for state changes (tabs, filters, validation errors) so they never cause layout shift.
- Defer, pause or thin heavy animation, video and canvas work offscreen and when the tab is hidden; respect reduced motion.
