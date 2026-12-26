---
name: say
description: Speak your prompt instead of typing it. Recorded and recognized on this computer, nothing is uploaded.
argument-hint: "[anything you want to type along with it]"
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/src/say.js" *), mcp__plugin_yap_yap__prepare_speech_model
---

The user spoke this prompt with `/yap:say`. It was recognized on their computer:

<spoken>
!`node "${CLAUDE_PLUGIN_ROOT}/src/say.js" --assistant`
</spoken>

They typed this along with it (often nothing): $ARGUMENTS

Do what they asked, exactly as if they had typed it.

- Speech has no spelling. When a spoken word is clearly a file, function, branch, package or command in this project ("use auth hook" for `useAuthHook`), use the real name; look it up when unsure. If two names fit and the difference matters, ask.
- If a sentence is garbled and the meaning changes what you would do, say what you understood and ask before changing anything.
- If the text above is one line in brackets that starts with `[Yap:`, nothing was recorded. Say what it says in a sentence. When it says the speech model is not on this computer yet, call `prepare_speech_model` until it answers that the model is ready, then tell the user to run `/yap:say` again.
