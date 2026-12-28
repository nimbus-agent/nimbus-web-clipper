# Checklists: Options and pairing

How to read these steps: [Development](../development.md#how-to-read-the-checklists).

## Manual verification — Connection management (Options)

1. **Unpaired state:** with no connection stored, open Options → the **pairing form**
   is shown (gateway URL + code + Pair); the Connection panel is hidden.
2. **Pair → paired panel:** complete a pairing → the form is replaced by
   *"Paired as "<label>" to <origin>, since <date>."* and an **Unpair** button.
3. **Persistence:** reload the Options page → it still shows the paired panel (state
   comes from the service worker, not the page).
4. **Unpair two-step:** click **Unpair** → it becomes *"Click again to confirm
   unpair"* with a **Cancel**; click **Cancel** → reverts (still paired); click
   **Unpair** twice → returns to the pairing form.
5. **Token never exposed:** with DevTools open on the Options page, confirm no
   bearer token appears in the DOM or in the `connection-status` message payload
   (only label/origin/pairedAt).
6. **Re-pair after unpair:** pairing again from the form returns to the paired panel.
7. **Queued clips survive unpair:** with offline clips queued ([Slice 3](./clipping.md#manual-verification--slice-3-offline-retry-queue)), unpairing
   leaves them queued; after re-pairing they drain on the next flush.
8. Repeat 1–6 in Firefox.

## Manual verification — Setup that works (discovery, connection health, the trust panel)

Prereq: a Nimbus gateway available to start/stop on demand. Step 1 needs a
fresh, never-paired profile; steps 2–6 need to be able to stop and restart the
gateway. Step 8 folds in the [Service lanes (C2.3)](./agent-lanes.md#manual-verification--service-lanes-c23) manual pass — its
steps 1–4 now run on every PR (see that section), so this is a quick human
sanity check alongside the suite, not the thing that proves the slice works.

1. Load unpacked in Chrome. On a fresh profile, Options shows stage 1 active
   and 2–3 dimmed.
2. With the gateway stopped, press **Find my gateway** → "No gateway found",
   URL field still editable.
3. Start the gateway, press it again → the URL fills in.
4. Pair. Stages 2 and 3 open; the health line names the origin.
5. Clip a page, reopen Options → the health line reports the last clip.
6. Stop the gateway, reopen Options → "Can't reach …", and stages 2 and 3 are
   **still usable** (confirm Unpair is clickable).
7. Repeat 1–6 in Firefox.
8. **C2.3 backlog:** on a GitHub/GitLab/Bitbucket/Jira/Jenkins dashboard,
   confirm the three service lanes render and answer, and that the ambient cue
   stays silent there. See [Service lanes (C2.3)](./agent-lanes.md#manual-verification--service-lanes-c23)
   for the fuller version of this pass.
