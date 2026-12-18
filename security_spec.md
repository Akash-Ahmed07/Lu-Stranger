# LU Strangers Firestore Security Specification

## 1. Data Invariants
1. **No Account Creation, Strict Schema Shapes**: Because LU Strangers is an anonymous zero-signup chat app, all documents enforce strict `hasAll` / `hasOnly` field sets, string length boundaries, regex-validated IDs, enum values, and `request.time` server timestamps.
2. **No Shadow Fields**: Unknown/extra fields (`isAdmin`, `role`, etc.) are rejected on every create and update.
3. **Immutable Room Participants & Creation Metadata**: Once a `rooms/{roomId}` document is created with `participantA` and `participantB` (`participantA != participantB`), those participant IDs, `roomId`, and `createdAt` can never be modified.
4. **Master Gate for Messages**: A message under `rooms/{roomId}/messages/{messageId}` can only be created when the parent `rooms/{roomId}` exists, is `'active'`, and `senderId` is either `participantA` or `participantB`. Messages cannot be updated after creation.
5. **Terminal State Lock on Rooms**: Once `rooms/{roomId}.status` becomes `'ended'`, no further status reversion to `'active'` or new messages are permitted; only cleanup deletion is allowed.
6. **Write-Only Reports & Feedback**: Public reads (`get`, `list`), updates, and deletes are completely blocked on `/reports/{reportId}` and `/feedback/{feedbackId}` to protect reporter transcripts and anonymous feedback.

## 2. Adversarial "Dirty Dozen" Payloads (Must Return PERMISSION_DENIED)
1. **Oversized ID**: Create `/presence/<150-char string>` -> denied by `isValidId()`.
2. **Shadow Field Injection**: Create `/queue/{id}` with extra `isVerified: true` -> denied by `hasOnly(...)`.
3. **Spoofed Timestamp**: Create `/presence/{id}` with client `Date` instead of `request.time` -> denied by `updatedAt == request.time`.
4. **Self-Match Room**: Create `/rooms/{roomId}` where `participantA == participantB` -> denied by `data.participantA != data.participantB`.
5. **Non-Participant Message**: Create `/rooms/{roomId}/messages/{msgId}` with `senderId` not matching `participantA` or `participantB` -> denied by Master Gate `get()`.
6. **Oversized Message**: Create message with `text.size() > 1000` -> denied by `text.size() <= 1000`.
7. **Message in Ended Room**: Create message when parent `rooms/{roomId}.status == 'ended'` -> denied by Master Gate `get()`.
8. **Room Participant Hijack**: Update `/rooms/{roomId}` changing `participantA` -> denied by `affectedKeys().hasOnly(...)` + immutability check.
9. **Re-open Ended Room**: Update `/rooms/{roomId}` changing `status` from `'ended'` back to `'active'` -> denied by Terminal State Lock.
10. **Read Safety Reports**: `get` or `list` `/reports/{reportId}` -> denied (`allow read: if false`).
11. **Read Feedback**: `get` or `list` `/feedback/{feedbackId}` -> denied (`allow read: if false`).
12. **Oversized Report Transcript**: Create `/reports/{reportId}` with `transcript.size() > 250` or unvalidated item -> denied by array guard.
