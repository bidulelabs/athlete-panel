# Privacy and security

Your database runs on your infrastructure. The application does not require an author-hosted account service or model backend. Self-hosting gives you control over storage and access; it does not automatically secure a server.

- **Credentials:** Garmin keys and cached tokens are encrypted at rest with AES-256-GCM using the server-held application key. Owner passwords use salted scrypt hashes; session and grant tokens are hashed in storage.
- **Access:** your private login stays valid until you sign out or the session is revoked. **Sign out other devices** in Settings ends every other browser session. Console password recovery signs out all devices and revokes agent grants. Login throttling and browser-origin checks protect the application. Use HTTPS for remote access. [Owner sessions](features/owner-sessions.md)
- **Agent setup.** The downloadable CLI runs locally with your operating system permissions. Check the origin and release and use only a trusted instance. Its checksum helps catch an incomplete or mismatched download. Credentials are stored separately per instance in private, unencrypted files. [Connection guide](ai-agents.md#connect-an-agent)
- **Agent sharing:** general connections share the selected categories across all history through the approval day. Plan and Full coaching also share planning context from that day onward. The agent may send this information to its model provider. Private narrative notes are excluded by default; applicable goals and injury constraints are still shared. Review the scope before approval.
- **Host authority:** API grants constrain the HTTP workflow. They do not sandbox an agent that also has access to server files, database credentials or your operating-system account. Source plugins likewise run as trusted code.
- **Recovery:** protect `.env`, local agent configuration and exported context. Keep application and backup keys separately recoverable, enable off-host backups, and test restoration.

Report suspected vulnerabilities privately using the [GitHub reporting form](https://github.com/bidulelabs/athlete-panel/security/advisories/new). Include a synthetic example and the affected version. Keep credentials and real athlete records out of reports.
