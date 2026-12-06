# Legacy Supabase SQL Migrations (Archived — P1A)

These PostgreSQL schema and Row Level Security migration files were created during **WattWise P1A** and are kept strictly for historical reference.

In **WattWise P1B.1**, the project owner approved migrating authentication and persistence from Supabase to **Firebase Authentication** and **Cloud Firestore**. Active data schemas and security rules now live in:

- `/firebase-blueprint.json` — Firestore entity schema intermediate representation
- `/firestore.rules` — Deployed workspace-scoped Firestore Security Rules
- `/firestore.indexes.json` — Optional composite index definitions
- `/security_spec.md` — Security invariants and adversarial payload specification

Do not execute these SQL files for active Firebase deployments.
