A crewmate on a computer that runs work may ask the captain to add an MCP server at an https address (docs/integrations.md, "Asking for a server").
The computer sends the name, the address and the crewmate's reason through the new `inf:work:ask-mcp-server` request, and the home keeps the ask, raises its own card and runs the sign-in where it is; nothing connects on the computer.
A computer sends the request only to a home that lists this change, and otherwise answers its crewmate that the home cannot ask for a server yet.
An older home never receives the request.
