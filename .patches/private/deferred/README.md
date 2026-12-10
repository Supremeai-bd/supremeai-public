# Deferred private-repository patches

`voice-intelligence-layer.patch` is preserved here for manual re-targeting; it is not an automatic sync input.

The patch changes paths such as `src/App.tsx` and `src/api/routes/media.ts`. On the target repository `Supremeai-bd/supremeai` main at `750e226fd74ca10044ed67c5d19adc00a60a7368`, neither root `src/` nor `public-mirror/src/` exists. The corresponding `src/App.tsx` paths return 404, so the patch cannot apply to the current target layout. Keeping it at `.patches/private/` top level makes every main push retry the same failing sync.

The patch bytes remain unchanged in this directory. Do not move it back to `.patches/private/` until it has been re-targeted for the current private-repository layout and `git apply --check` succeeds against a clean target `main` checkout.
