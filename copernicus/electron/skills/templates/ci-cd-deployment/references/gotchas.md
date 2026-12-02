# Known Failure Patterns

- **Gemini loops on commit without `--no-commit` instruction**
  - **Symptom:** Agent runs out of tokens or loops indefinitely on failed tests or empty patches.
  - **Cause:** Missing explicit `--no-commit` instruction, causing the agent to repeatedly try to commit broken code.
  - **Fix:** Provide clear instructions, or explicitly request the agent to pause for review before committing.

- **Parallel dispatch clobbering shared files**
  - **Symptom:** Git merge conflicts on shared resources like `main.ts`, `preload.ts`, or database schema files.
  - **Cause:** Multiple agents working simultaneously on overlapping features without isolated branches or locks.
  - **Fix:** Ensure stories modify isolated components, or serialize tasks that edit core shared files.
