# Privacy policy: Release Readiness for Jira

Last updated: 15 December 2026

Release Readiness is a Forge app built for the Atlassian Codegeist 2026 hackathon by Nimit Sharma.

## What the app accesses

The app reads Jira data on the site where it is installed: projects, versions (releases), work items,
their status history, comments, attachments and links. It reads this data only when a user asks for
a readiness check, and only as that signed-in user, so it never shows anything the user cannot already
see in Jira.

If a user confirms it, the app creates test gate work items in the user's Jira project.

## What the app stores

Only small readiness snapshots, in Atlassian's Forge storage: the release id and name, the verdict,
the score, how many findings there were, and when the check ran. It stores no personal data, and it
does not copy or keep the contents of work items.

## Emails

When a release's verdict gets worse, the app asks Jira to email the project lead and the watchers of
one of the release's work items. Jira sends the email through its own notification service.

## Where data goes

Nowhere outside Atlassian. The app runs entirely on Atlassian's Forge platform and makes no calls to
external servers. Explanations in Rovo chat are produced by Atlassian Rovo under Atlassian's own terms.

## Contact

Questions: sharmanimit18@outlook.com
