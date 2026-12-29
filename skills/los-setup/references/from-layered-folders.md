# From existing L0 to L4 folders

The L0 to L4 folders become sources in Company Brain. The files stay where they are. Existing tools can stay installed during the change.

1. Find the business folder: the one that directly contains the L0 to L4 folders.
2. Run `los brain import-plan <business folder> --core <company-brain folder> --folder <company folder>`. It changes nothing.
3. Show the person, per layer: how many files are readable, which are unfilled templates (`unfilled`), and which need `ingest` because they are not plain text (`needs_ingest`). Unfilled templates hold no knowledge. Suggest filling or moving them out before linking.
4. Review the proposed folders, access areas and `skipped` counts with the person. The inventory is an estimate. A link covers a whole folder, and sync also processes any earlier links. Company Brain applies its own filters. Keep private content out of those folders. Only run the listed commands with specific authorization and a trusted local core. For the cloud version, the person imports files in the app.
5. Linking makes text searchable. It does not put any rule in force. Propose the few rules and decisions people really use, each with a literal excerpt, and leave approval to the person, inside Company Brain.

These layers rank by position: L0 overrides L4. Company Brain ranks by what is approved and current. When two files disagree, show both to the person instead of applying the old ranking.

This release covers software development. Business squads are outside its scope. Neither the old runtime nor these folders are required for new projects.
