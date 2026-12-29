# Can I transcribe a meeting clip offline?

[Try the file transcriber](https://yapapp.cc/audio-to-text?utm_source=github&utm_medium=readme&utm_campaign=mac_offline_test&utm_content=browser_check). Use a short recording with no sensitive information. Finish one clip while online to load the model. In the same tab, disconnect every network and choose a different clip. Check for an unusual word or a meeting time in the result before reconnecting.

[Inspect the browser runs](https://github.com/founden-bot/yap-checks/actions?query=branch%3Abrowser-offline-proof) or run the commands in [the workflow](.github/workflows/verify.yml) on Ubuntu with Node.js. On macOS, skip the Ubuntu package setup and use the built-in speech synthesizer. Both write to temporary files. This is a Chromium test. Only the separate signed engine check requires an Apple Silicon Mac. The browser stays muted.

* **Full transcriber.** The script switches Chromium offline with service workers blocked, rejects new requests and requires a previously working request to fail. It creates a new recording, selects it and checks the words in the result.
* **Mac purchase path.** The script checks the downloaded ZIP against the hash prefix in the link and intercepts the checkout request and analytics events. It checks which app and licence were selected. The [signed Mac engine test](https://github.com/founden-bot/yap-checks/tree/mac-offline-proof) separately checks the actual ZIP and runs the recognizer in a process with networking denied.
* **Short test.** When the Mac page offers the short test, the workflow also tests a file and synthetic microphone input after disconnection. Read the run summary to see which tests ran.

The checks establish which speech an offline browser or recognizer can transcribe. They cannot establish what the whole app does after reconnection. [See the Mac download and one-time licence](https://yapapp.cc/mac?utm_source=github&utm_medium=readme&utm_campaign=mac_offline_test&utm_content=browser_check).
