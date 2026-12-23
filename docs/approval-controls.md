# Approval controls

The world setting **Owners may confirm their PC approvals** is on in a new world. A world that ran an earlier version of the system keeps it off until its GC turns it on, so an update never hands players approval rights by itself. While it is on, an owner can change approval checkboxes on their own agent and its items. Sheet controls and document creation/update hooks use the same permission check. Each changed checkbox records the initiating user's ID, name, time and decision; the sheet displays the record.

The audited item fields are Possession approval, contact theme confirmation, manual prerequisites and historical acquisition eligibility. Training's Networking contact confirmation uses the same policy. The policy also checks initial embedded items in actor imports. NPCs, unowned PCs and world items remain GC-only for these approvals.

GC review tools that resolve history, disclose secret information, place campaign assets, or change world state remain GC tools. Ordinary declaration checkboxes in action dialogs retain their existing rules. **Trust the table** affects dialog confirmations; **automatic relay approval** affects requests sent to a connected GC. Neither setting delegates actor or item approvals.
