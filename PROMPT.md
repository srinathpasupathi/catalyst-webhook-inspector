# Prompt

Open this repo in your coding agent and paste this:

```text
Set up and deploy this webhook inspector to my own Catalyst by Zoho project.

Read README.md and AGENTS.md first and follow them. Then:

1. Check that I have Node.js 22 or later and the Catalyst CLI, and that I'm logged in. If I'm not, ask me to run `catalyst login` myself.
2. Ask me for my Catalyst org ID and project ID. Don't guess them or pick a project for me.
3. Run `npm run setup` and `npm test`. Stop if anything fails.
4. Tell me exactly how to create the three tables in the console, with every column, type and setting from the README, and how to remove the App User permissions. Wait until I say it's done.
5. Link the folder with `catalyst init` as in the README and keep the existing catalyst.json.
6. Copy the two example config files. Ask me to run `npm run new-key` myself, keep the key, and put only the hash into functions/inspector/catalyst-config.json. I should not paste the key into this chat. Check that git ignores the file.
7. Show me the project you will deploy to and wait for my yes. Then run the deploy command from the README.
8. Tell me how to create the job pool and the hourly cron in the console.
9. Ask me to open the page, create an inbox and give you only its receiving address. Send one JSON request to it and ask me what I see.

Tell me which headers are never kept, and why a missing header may still have been sent.
Don't loosen the header rules, the owner check or the page's Content-Security-Policy to get past an error. If something in the README turns out to be wrong, tell me.
```
