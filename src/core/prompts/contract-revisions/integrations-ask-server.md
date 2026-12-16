# A crewmate asks for an MCP server and wakes once it connects

Built from the approved plan for one-click MCP server sign-in from a card, with the choice that any crewmate may raise the app's own card for a server.
A crewmate whose work needs an MCP server the integrations list lacks asks through `infinitary-integrations-axi add <name> <https-address> --reason`.
The host refuses a program server, which stays the first mate's `integration-add-mcp`, answers at once for an address already connected, refuses an unsafe data reader, and otherwise keeps the ask and raises its own card; a later ask for the same address joins that card.
The captain's Connect and sign in opens the filled-in MCP form, which connects at once, and the sign-in stays theirs.
The new `mcp-server-ask-ended` wake tells each waiting task once that the server connected, with its actions, or that the captain chose Not now, cancelled, the sign-in failed, or the 15-minute limit passed; its one home is that wake's words.
The crewmate's integrations line now names the command and the wake; its one home is `CREWMATE_INTEGRATIONS_LINE`.
The first mate's fixed context is unchanged: both are served to crewmates only.

`node scripts/served-sentences.ts` marks no served sentence removed or altered, for the crewmate or the first mate.
The crewmate's prompt gains three sentences, after "Nothing runs; the captain's Allow for this task on its card covers each ticked row's calls.":

1. "When the work needs an MCP server the list lacks, ask for it: `infinitary-integrations-axi add <name> <https-address> --reason 'why it is needed'`."
2. "The app raises its own card and the captain signs in; you hear once, as mcp-server-ask-ended, whether it connected."
3. "A program server is the first mate's to add."
