# Synapsed privacy policy

Last updated: 25 October 2026

Synapsed is a product-discovery tool. You upload customer research (interviews, surveys, support tickets, documents, audio), and Synapsed finds the problems in it and helps you plan what to build. This page says what it stores, who handles it, and how to remove it.

## What Synapsed stores

- **Your account:** your name and email address, or the basic profile from Google if you sign in with Google. Passwords are handled by the sign-in service and are stored hashed.
- **Your workspace:** the company, industry and campaign details you enter, and the members of the workspace with their roles.
- **Your research:** the files and text you upload, transcripts of audio you upload, and what the analysis produces from them (insights, themes, roadmap items, PRDs, chat history).
- **Jira connection (optional):** if an owner or PM connects Jira, Synapsed stores the Jira site name and address, the chosen project and issue type, and the access and refresh tokens Atlassian issues. The tokens are encrypted and are never shown in the app. Synapsed does not store your Atlassian password, does not copy Jira users or account IDs, and keeps no copy of your Jira issues beyond the issue key of each PRD it sent.

## Personal details in your research

Before text is stored or sent to an AI model, Synapsed replaces names, email addresses and phone numbers it finds with placeholders such as `<PERSON>`. This is automatic detection and is not perfect, and for languages other than English and Malay only emails and phone numbers are caught. Uploads in those languages are marked so you can review them before approving. Please do not upload research you have no right to use.

## Who handles your data

Synapsed uses these services to run. Each receives only what it needs for its job.

| Service | What it does | What it receives |
| :--- | :--- | :--- |
| Neon | Database, sign-in and file storage | Everything Synapsed stores |
| Vercel | Hosts the website and the API | Requests to the app |
| Groq, Google (Gemini), AI Singapore (SEA-LION) | AI models that transcribe audio, analyse research, answer chat questions and write PRDs | The scrubbed text or audio being processed, one request at a time |
| Google | Sign in with Google, and the sender of sign-in emails | Your email address and basic profile |
| Atlassian | Jira, only if you connect it | The PRD you choose to send, as an issue |

Synapsed does not sell your data, does not show advertising, and does not train models of its own on your research. The AI providers above run on their own terms, and some free plans allow a provider to use submitted text to improve its services; Synapsed has no control over that, so keep material you could not share with them out of your uploads.

## How long it is kept, and how to delete it

Your data is kept until you delete it. An owner or PM can delete a campaign, which removes its sources, insights, themes, roadmap, PRDs and stored files. An owner can delete a whole workspace. Disconnecting Jira in Settings deletes the stored tokens; to also remove Synapsed's access from your side, remove it under connected apps in your Atlassian account. To delete your account, or to ask what is held about you, use the contact below.

## Security

Every request is checked against the signed-in user, and the database only returns rows from workspaces the user belongs to. Connections use HTTPS. No system is perfectly secure, so keep sensitive material out of what you upload.

## Contact

Questions or deletion requests: open an issue at <https://github.com/PravinRaj01/Synapsed/issues>.

## Changes

If this policy changes, the date at the top changes with it.
