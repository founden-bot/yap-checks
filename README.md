# Does the signed Mac speech engine need a connection?

This check uses the [public Mac download](https://yapapp.cc/mac?utm_source=github&utm_medium=readme&utm_campaign=mac_offline_test&utm_content=mac_engine). It runs the packaged speech recognizer with synthetic speech. No microphone, account or payment is required.

[See runs and read the logs](https://github.com/founden-bot/yap-checks/actions?query=branch%3Amac-offline-proof) or run `node engine.mjs` on an Apple Silicon Mac with Node.js and macOS 14 or later. This downloads the pinned release and its English model to a temporary directory. You can read the entire check in [engine.mjs](engine.mjs).

1. Compare the ZIP with the published SHA-256 and verify the app signature and signing identity.
2. Prepare the model online. Close the recognizer. Test that a request to the site works.
3. Start a fresh process in a macOS sandbox denying network access. Require the same request to fail.
4. Start the recognizer inside that sandbox, give it a sentence and check for the meeting details in the resulting text.

A pass demonstrates offline recognition in the named version. Account checks, updates, the desktop interface and what happens after reconnecting are outside this test. For a test in the app, complete setup online, disconnect Wi-Fi and Ethernet, open a blank note and hold Fn while saying a sentence you just made up. Release Fn and compare the text before reconnecting.
