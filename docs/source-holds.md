# Pause collection or take down a listing

A request to stop crawling and a request to remove displayed content are separate decisions. A public URL alone establishes neither permission nor identity. Keep the request, evidence, owner and decision in a restricted case record. Never put a reason, email or access token in workflow configuration.

## Pause new reads

1. Identify the host, its aliases, subdomains and any separately hosted feeds. Check for shared hosting before choosing the scope. Use a domain you intend to cover in full. A parent covers its subdomains. A subdomain leaves the parent alone.
2. Set the private Actions secret `CAMPFIT_PAUSED_HOSTS` for both the refresh and overdue staff crawl workflows. Supply the same runtime setting to the worker, app and any separate operator jobs, then replace their processes. Preserve previous entries. For example, `example.org,news.example.test` blocks that parent domain and the second subdomain. Use ASCII hostnames only. Omit paths, ports and wildcards. Invalid configuration blocks reads. An unset or empty list permits normal operation.
3. Stop in-flight work separately. A job already running keeps its original configuration. Check the next selection and log counts. Do not probe a paused publisher to verify the block. Test with an invented domain. If every requested source is held, the sweep stops before starting a run. A mixed sweep can complete for the remaining feeds. Account for the omissions in coverage review.
4. Remove a hold only after an owner records the new scope and permission. Update the same places and restart. Check a permitted sample before resuming a full sweep.

The controls apply to curated source selection, known camp selection, the application’s guarded web requests and Lookout checks. They are operational controls, not a network firewall. Independent clients, aliases, queued publications, existing snapshots and downstream copies need separate handling. Verify the specific collector before promising a site-wide stop.

## Review publication separately

Classify whether the request concerns access, inaccurate facts, copied material, personal information, safety or the whole listing. Escalate safety and privacy risks promptly. Verify the requester's relationship through a known channel without disclosing private details. For a substantiated listing removal use the existing staff archive action with a non-sensitive case reference. Archive a provider only when the decision covers all its camps. Review pending proposals, duplicates and alternate sources so the item is not reintroduced.

Verify the public listing, search, exports, cache and any partner copies. Archiving is reversible and does not erase stored evidence. Review retention and any legal holds before deletion. Record what changed and when. Treat restoring a listing and resuming collection as independent actions.
