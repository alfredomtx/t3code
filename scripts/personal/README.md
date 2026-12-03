# Personal release command

The [T3 automation instructions](https://github.com/alfredomtx/configs/blob/main/agents/automations/t3-personal-nightly.md) own upstream integration and repair chats. GitHub Releases and T3 history record progress.

Set the build environment from those instructions. Run `node scripts/personal/nightly.mjs --check` for a read-only prerequisite check. After committing an upstream merge, run `node scripts/personal/nightly.mjs --upstream-tag <official-tag> --revision <1..999>` to build and check the package. Add `--publish` to push source and publish through a GitHub draft.

The command prints its artifact and log directory. It does not install updates or restart user apps.

## Native agent browser with the standalone backend

On macOS, the agent browser can use the desktop browser when Local environment is off and the standalone backend listens on `127.0.0.1`. Install matching desktop and backend builds that support the native relay. Both `userdata` directories must be owned by your account and have mode `0700`.

Create an empty `enable-native-agent-browser` file with mode `0600` in the backend's `userdata` directory. If the desktop uses a different `userdata` directory, create a second `0600` file there with the absolute path to the backend's `userdata/desktop-browser.sock` on one line. Start or restart the backend before launching Personal so the desktop can read the backend's environment ID. No network port is added. Remove both opt-in files and restart to disable the relay.

Open the site with the agent browser, then use the visible tab to approve FastPass yourself. Once signed in, ask the agent to continue in the same tab. The browser profile retains its own site permissions.
