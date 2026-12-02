# Security and correctness follow-up

The browser application currently accesses Firestore directly. UI-side validation is not a security boundary: before deploying restrictive rules, migrate booking creation, cancellation, doctor activation-code redemption, and queue mutations to trusted Cloud Functions. Patient booking reads also need a private access design (the current public Firestore reads expose patient details).

`hardening.js` contains client-side correctness and output-encoding improvements and is loaded after the legacy scripts. It does not replace server-side authorization. Do not treat the supplied rules as production-safe: public `doctors` updates can change clinic fields, and public booking reads disclose names and phone numbers.

## Validation still required

- Configure Firestore Security Rules and test them in the Firebase Emulator before deployment.
- Move activation-code consumption and queue transitions into authenticated/transactional backend operations.
- Add automated tests for concurrent booking, cancellation, future appointment status, and clinic deletion/reindexing.
- Never deploy to the live Firebase project as part of this repository change.
