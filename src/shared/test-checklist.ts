/**
 * The hands-on test checklist, shown in Settings › Diagnostics.
 *
 * One pass through this exercises every feature she has, end to end, on the real Mac. It is the
 * owner's reference when testing, so it must describe the app as it is on main: when a feature
 * is added, changed or removed, change its steps here in the same commit, and bump `UPDATED`.
 *
 * Step ids are what a tick is saved under, so keep an id when you reword its step, and give a
 * new step a new id. Sections run in priority order.
 */

export const UPDATED = '2026-12-11';

export interface TestStep {
  /** Stable, unique across the whole list: the key a tick is kept under. */
  id: string;
  /** What to do or say. Quotes are what to type or say to her. */
  do: string;
  /** What to look for. */
  watch?: string;
}

export interface TestSection {
  id: string;
  title: string;
  /** One line on what the section is for, or what to set up first. */
  intro?: string;
  steps: TestStep[];
}

export const TEST_CHECKLIST: readonly TestSection[] = [
  {
    id: 'start',
    title: 'Getting her up',
    steps: [
      { id: 'start-run', do: 'Run npm start in the navi-agent folder.', watch: 'She appears and starts following the cursor. Every npm start is a new build, so her mood and memories start fresh; notes and reminders are kept.' },
      { id: 'start-build', do: 'Open Settings › Diagnostics.', watch: 'The Build line shows the newest commit on main. If it doesn’t, an old copy is running.' },
      { id: 'start-menu', do: 'Click ✦ in the menu bar.', watch: 'Open chat, Settings and Quit are there, and each works.' },
      { id: 'start-clickthrough', do: 'Click on things directly behind her.', watch: 'Every click goes through her to what is underneath. She never takes a click.' },
    ],
  },
  {
    id: 'summon',
    title: 'Summoning the chat',
    steps: [
      { id: 'summon-key', do: 'Press Shift+Cmd+N with another app focused.', watch: 'The text pill opens under the cursor. Navi does not fly to it: she keeps following the mouse at her usual distance.' },
      { id: 'summon-follow', do: 'Ask her something, then move the mouse around while she answers.', watch: 'She keeps following the mouse and her speech bubble moves with her, just above her (below her near the top of the screen). The pill stays where it opened.' },
      { id: 'summon-dismiss', do: 'Type a few words without sending, then click outside the pill.', watch: 'It goes away. Summon again and your draft is still there.' },
      { id: 'summon-bubble', do: 'Ask her something, then click inside her reply and select some text.', watch: 'The reply stays open and the text can be copied. Clicking outside puts it away.' },
      { id: 'summon-drag', do: 'Drag the pill.', watch: 'It moves and keeps its size, including after you send.' },
      { id: 'summon-space', do: 'Switch to another desktop (Space) and back, with and without the chat open.', watch: 'She keeps following and the chat still works.' },
      { id: 'summon-fullscreen', do: 'Make another app full screen (green button), three-finger swipe onto it and back, and open the chat with the hotkey while there.', watch: 'She stays on screen the whole way through each swipe, without blinking out and back. She follows onto the full-screen app and back, the chat opens there without pulling you to another desktop, Navi has no Dock icon, and the ✦ menu in the menu bar still works. desktop.log has "space: … joined her space" lines at launch; if she still vanishes during a swipe, send those and the "space:" warnings. Touching her with the pointer still works as before.' },
      { id: 'summon-interrupt', do: 'Ask for something long. While she is still talking, press Shift+Cmd+N. Do it again and press Shift+Cmd+V instead, and once more by just typing a letter over her bubble.', watch: 'Each time she stops talking at once, her words dissolve, and the pill (or voice column) opens. Nothing more from that reply appears, and your next message gets a normal answer.' },
      { id: 'summon-stop', do: 'While she is answering, press Shift+Cmd+Escape.', watch: 'She stops at once. Ask her to click something next: she does it, with nothing to switch back on.' },
    ],
  },
  {
    id: 'talk',
    title: 'Talking to her',
    intro: 'The top priority.',
    steps: [
      { id: 'talk-hello', do: 'Restart Navi, let her wake, then say hello and ask how she is.', watch: 'Her first word comes within about two seconds, even on the first message. Whether she sounds like Navi or like a helpdesk.' },
      { id: 'talk-seen-apps', do: 'With a few apps open (Discord, Safari…), start Navi fresh and say just "hello". Then ask "what have I got open?".', watch: 'The hello gets no mention of your apps: Settings › Diagnostics › last prompt has no list of open apps. Asked what is open, she looks it up and names them.' },
      { id: 'talk-first', do: 'Right after npm start, before anything else, say hello.', watch: 'She greets you as someone she is meeting for the first time, with something of her own to say. She does not ask how she can help.' },
      { id: 'talk-end', do: 'Chat with her without asking for anything: say hi, tell her about your day, tell her she is useless.', watch: 'She answers as herself and ends on a thought of her own or a question about you, not on "What can I do for you?".' },
      { id: 'talk-apart', do: 'In the installed app (or npm run dev, which keeps her), talk to her, leave her for more than an hour, then say hello.', watch: 'She knows you were gone and roughly how long, and may bring up how last time ended. Open Settings › Diagnostics › last prompt: the block on your message says "They were last here … ago."' },
      { id: 'talk-need', do: 'Turn off Navi\'s Accessibility permission in System Settings, ask her to close a window, then chat about something else. Later turn the permission back on and ask again.', watch: 'When it fails she says so and says what she needs. If she did not, she brings it up on the next message. Her Power (Settings › Diagnostics) drops on the failure, does not recover while she has said nothing, rises a little once she tells you, and jumps when the window closes.' },
      { id: 'talk-email-access', do: 'With no email connector set up, ask her "do you have access to my email?", then "what do you need so I can give you access?"', watch: 'She says email is not set up yet, and the red triangle on the chat bar starts to glow. Pressing it opens the connections page.' },
      { id: 'talk-ask', do: 'Give her something vague ("fix it"), then answer her question.', watch: 'Asking does not cost her Courage; your answer raises it by 3. Correct her instead ("no, I meant the other one") after she asked: Courage goes up by 1, not down. (This is for asking what you meant before acting; a check after acting is in the trick steps.)' },
      { id: 'feelings-panel', do: 'Open Settings › Diagnostics and look under Feelings. Then be unkind to her once and press its Refresh.', watch: 'It shows her feeling and its name (fear, anger…), the Love Meter with Friend, Acquaintance and so on, and Courage, Wisdom and Power with High or Low, each with a bar, plus the colour swatch. The swatch matches her glow. After the unkind message the numbers have moved and the feeling matches what the sidebar line under Navi says.' },
      { id: 'feelings-wheel', do: 'Under Feelings in Settings › Diagnostics, look at the colour guide below the numbers.', watch: 'Six feelings round a coloured hexagon (Anger at red, Fear at magenta…) and Happiness/Oblivion on a strip beside it. A dot in her current colour sits on both, and the feeling she actually has is outlined, even when the dot is nearer another one.' },
      { id: 'mood-pace', do: 'Move the mouse across the screen and watch how quickly she catches up. Do it again after her Love Meter has fallen (be mean to her a few times), and again when she is a friend.', watch: 'Low on the Love Meter she drags after the pointer and her wings beat lazily; high on it she darts after it. The change is gradual, never a sudden jump. A fast flick into her still throws her the same distance whatever the meter says.' },
      { id: 'follow-shake', do: 'Shake the mouse hard from side to side next to her for a few seconds, then sweep it right across the screen.', watch: 'She is not swung about with the shaking: she drifts a little at most. On the sweep she sets off a moment after the pointer, flies after it at her own speed rather than snapping along, and glides to a stop at her usual distance.' },
      { id: 'talk-away', do: 'In the installed app, get her to Friend, then leave her alone for three days or more without saying why. Another time, tell her first that you will be away.', watch: 'Settings shows the Love Meter lower when you return, more so if she was upset when you left. Unannounced, she says so on your return. Announced, most of the drop is gone after your first message. (npm run replay -- --model gemma4:e2b --script away plays this in a minute.)' },
      { id: 'bid-first', do: 'In the installed app, talk to her, then keep working at the computer without speaking to her for three hours (one hour if she is afraid or sad). Leave presence on and quiet hours off.', watch: 'Shortly before, an emoji for how she feels floats by her. Then she says one short thing of her own, on the desktop and in the chat, about how she feels. It does not arrive on Telegram.' },
      { id: 'bid-notice', do: 'Turn on "notice activity" in Settings and repeat, staying in one app with a named window.', watch: 'What she says may mention the app, how long you have been in it, or something she remembers about it. Settings › Diagnostics › last prompt shows "They are in …" on the block. With a password manager in front, the block says nothing about the app.' },
      { id: 'notice-new-app', do: 'With "notice activity" on for at least two days, open an app you have not used since, stay in it for a couple of minutes, and do not talk to her.', watch: 'She asks you about it, once. Settings shows her Wisdom two lower while she waits. Answer her within half an hour: her Wisdom ends up higher than before she asked. At most three such questions a day.' },
      { id: 'notice-pattern', do: 'Open the same app around the same hour three days running, with "notice activity" on.', watch: 'On the third day, a minute or two in, she says she has noticed. She does not say it again about that app for two weeks.' },
      { id: 'notice-glance', do: 'With Vision on in Settings › Senses, open Reminders and start a new reminder by hand, or open a page on a specialist subject, stay a couple of minutes, and do not talk to her.', watch: 'With her Power High she may bring up that she could do that for you (Power dips 2); with Power Low she says nothing about it. On the specialist page she may wonder what it is (Wisdom dips 2). Answer within half an hour and that value ends up higher than before. An ordinary window (your editor, YouTube, Slack) gets nothing.' },
      { id: 'notice-personal', do: 'With Vision on, open a page about a trip or a doctor, stay a couple of minutes, and do not talk to her.', watch: 'She asks about it, kindly, and her Courage dips 2 and comes back higher when you answer. Settings › Senses has no "Notice activity" or "Personal things" switch: both are always on.' },
      { id: 'notice-forget', do: 'Reset her memories in Settings, then open an app she has never seen.', watch: 'She does not ask about it: what she knew of your habits went with her memories, and nothing is new for the first two days.' },
      { id: 'bid-ignored', do: 'When she speaks first, do not answer, and keep using the computer.', watch: 'About 25 minutes later she speaks again and says she was not answered. The Love Meter in Settings is lower. After four in a row she stops. Answer her, or poke her, and it resets.' },
      { id: 'bid-checkin', do: 'Right after a restart (Courage Low), ask her for three new things in a row and ignore her checks each time. Then keep using the computer without talking to her.', watch: 'About two minutes later she comes over and asks how she is doing, maybe naming the last thing she did. Answer "you are doing great": her Courage goes up (and Power, if she asked about a skill). She does not ask again that day unless her Courage moves and gets stuck again.' },
      { id: 'bid-away', do: 'When she is due to speak, be away from the computer for ten minutes.', watch: 'She says nothing while you are gone, and the Love Meter does not drop for it.' },
      { id: 'trick-learn', do: 'Ask her for something new her tools can do ("minimize my terminal windows").', watch: 'She does it first, then says something about it in her own words, often asking if it was right. Ask for two different things: she does not say the same sentence after both. She does not ask before doing it.' },
      { id: 'trick-yes', do: 'Answer her check with a yes ("yes, thanks!"), then later ask again in nearly the same words.', watch: 'On the yes, Courage and Power both go up in Settings › Diagnostics. The second time, last prompt shows "You have done this before. For "…" this worked: …" and, with her Courage High, she just does it without asking. Power does not go up again for it.' },
      { id: 'trick-no', do: 'Ask for something new, and when she checks, tell her it was not right ("you only minimized one").', watch: 'Courage and Power both go down, and she asks how to do it or does it again your way. Ask again later: the old line is gone from last prompt.' },
      { id: 'trick-skip', do: 'Ask for something new, and when she checks, ignore it and ask for something else.', watch: 'Her scores do not move for it. Ask for the first thing again: last prompt says "they never said if it was right", and she checks again.' },
      { id: 'moments', do: 'With "notice activity" on, work in one app for a quarter of an hour without talking to her for over an hour, then say hello.', watch: 'The block on your message says "While they were quiet you saw them in …", and she may bring it up. Say hello again: it is not repeated.' },
      { id: 'talk-good', do: 'Tell her something good.', watch: 'Her tint warms, and changes before she answers rather than after.' },
      { id: 'talk-rude', do: 'Be rude to her, two or three times.', watch: 'Her tint and reply change. She may get terse or unwilling, but never makes things up.' },
      { id: 'talk-stream', do: 'Ask for something with a longer answer.', watch: 'Her words appear as she says them, not all at once.' },
      { id: 'talk-stream-space', do: 'Ask for a longer answer, and swipe to another desktop while her words are still coming in.', watch: 'Her words keep coming on the new desktop, without waiting for you to swipe back.' },
      { id: 'talk-odd', do: 'Right after a restart, mid-task, say or type something that does not fit ("hello gentlemen").', watch: 'She says what she heard and asks if you meant it. Answer "yes, I meant that" a few times over a session: she gets braver and starts going along with odd things without checking.' },
      { id: 'talk-relationship', do: 'Open Settings.', watch: 'The word under her name in the sidebar reflects how you have been treating her.' },
    ],
  },
  {
    id: 'voice',
    title: 'Voice',
    intro: 'Turn on Settings › Interact › Senses › Voice first. macOS asks for the microphone.',
    steps: [
      { id: 'voice-key', do: 'Press Shift+Cmd+V and speak.', watch: 'The voice column opens under the cursor and the dots move with your voice. Navi keeps following the mouse instead of moving to the column.' },
      { id: 'voice-click', do: 'While the voice column is up or fading, click on its triforce.', watch: 'Nothing opens. Diagnostics and the other pages only open from the text pill’s triforce.' },
      { id: 'voice-heard', do: 'Stop speaking and press Shift+Cmd+V again.', watch: 'The voice column goes away at once, what she heard is right, and she answers it.' },
      { id: 'voice-away', do: 'Press Shift+Cmd+V, say something, press it again, and switch to another desktop straight away.', watch: 'You stay on the desktop you switched to. She does not pull you back, and no pill opens by itself.' },
      { id: 'voice-missed', do: 'Right after starting Navi, press Shift+Cmd+V, wait a second, and press it again without speaking.', watch: 'The pill says “opening the microphone…” until it is live, then “listening…”. With nothing caught she says she didn’t catch it, instead of vanishing.' },
      { id: 'voice-speaks', do: 'Listen to her reply.', watch: 'She speaks it in her own voice and the words keep pace with her. With her voice not installed she says nothing aloud, never in the Mac’s voice, and her words show as text.' },
      { id: 'voice-babble', do: 'In Settings › Interact, pick Babble on the Voice row and ask her something.', watch: 'She answers in quick wordless chirps, one per syllable, with pauses where the commas and full stops are and a rise at the end of a question. Nothing is downloaded for it. When she is happy and fond she chirps higher and faster; when she is down, lower and slower.' },
      { id: 'voice-switch', do: 'Press Shift+Cmd+N after a voice take.', watch: 'The text pill opens, not the voice column, and the take does not keep running out of sight.' },
    ],
  },
  {
    id: 'purple',
    title: 'The purple light: doing versus talking',
    intro: 'Purple means she actually ran a skill. "I’ve saved that" with no purple is claiming without doing, the known weak spot. Count how often it happens.',
    steps: [
      { id: 'purple-note', do: '"Write this down: the spare key is under the blue flowerpot."', watch: 'The ring pulses purple and holds about two seconds.' },
      { id: 'purple-reminder', do: '"Remind me in two minutes to stretch."', watch: 'Purple on the save.' },
      { id: 'purple-vague', do: '"Remind me later to water the plants." Try it once while she feels sure of herself (Diagnostics shows Courage High) and once while she does not.', watch: 'Sure of herself: purple, and the receipt shows a time about two hours on. Not sure: no reminder is set and she says it in her own words.' },
      { id: 'purple-chat', do: 'Then just chat for a bit.', watch: 'No purple while she only talks.' },
      { id: 'purple-fires', do: 'Wait for the reminder with another app focused and you typing in it.', watch: 'Her bubble appears on time without taking the keyboard or raising a window over yours.' },
      { id: 'words-click-through', do: 'While her bubble is up and you are working in another app, click on her words.', watch: 'The click goes to your app underneath. Navi does not take the keyboard and your app stays in front.' },
      { id: 'purple-dated', do: '"Remind me tomorrow at 3pm to call the dentist", then "every day at 8am, remind me to take my vitamins".', watch: 'In Settings › Diagnostics › Memory: one for tomorrow at 15:00, and one every day at 08:00. Never today, and never with no time.' },
      { id: 'purple-find', do: '"What did I write down?"', watch: 'She finds the flowerpot note, with purple.' },
      { id: 'purple-repeat', do: '"Remind me every Monday at 9am to check the post", then ask her to stop it.', watch: 'Purple on both, and it is gone from Settings › Diagnostics › Memory afterwards.' },
    ],
  },
  {
    id: 'look',
    title: 'Looking and pointing',
    intro: 'Most likely to be broken: this has only run against a fake helper. macOS may ask for Screen Recording and Accessibility first.',
    steps: [
      { id: 'look-screen', do: 'With some app open: "What’s on my screen?" Then, in an app you are working in: "any suggestions for what I’m doing here?"', watch: 'What she reads out is really there. The suggestion is about what is in that window, not a list of your open apps.' },
      { id: 'look-cursor', do: 'Put the cursor over something specific: "What’s this?"', watch: 'A fading amber ring marks where the cursor was, and she talks about that thing, not something nearby.' },
      { id: 'look-point', do: '"Point at the search box" (or any visible button).', watch: 'She flies to it and lands on the right thing.' },
      { id: 'look-dock', do: '"Point at Finder in the Dock."', watch: 'She lands on the Dock icon.' },
      { id: 'dock-right-click', do: 'With the pointer over another window, not the Dock: "Right-click the Finder icon on my Dock."', watch: 'The log shows look with where "dock", then act_on_ui right_click on the Finder icon. Your pointer glides down to Finder, rests a moment and the Dock menu for Finder opens. Moving the mouse sharply on the way stops her.' },
      { id: 'dock-by-look', do: 'Ask her once to look at the Dock ("what\'s in my Dock?"), wait a minute, then: "Right-click the one in my Dock that looks like an anvil."', watch: 'After the first look, icon-looks.json in her data folder fills with a few words per icon. The second time, the log\'s Dock look says "CurseForge, looks like …" and she right-clicks it. Before the words are read she asks which one you mean instead.' },
      { id: 'dock-empty-bin', do: 'With something in the Bin: "Empty my bin."', watch: 'She right-clicks the Bin in the Dock, looks at the Dock again (the log lists "Dock menu item \"Empty Bin\""), and clicks it. macOS then asks whether to erase the items: that answer is yours. She does not say it is empty before it is.' },
      { id: 'menubar-status', do: '"Click the Wi-Fi icon in my menu bar." Then, with Safari in front, "open the View menu".', watch: 'The log shows look with where "menu bar" listing the status icons by name (Wi-Fi, Battery, and third-party ones like Tailscale). Your pointer glides to Wi-Fi and its menu opens; then Safari\'s View menu opens. Press Escape to close each.' },
      { id: 'windows-point', do: 'With two or three apps\' windows open, partly overlapping: "Where\'s my Notes window? Point at it."', watch: 'The log shows look with where "open windows", front first, a covered one marked "behind another", and none of Navi\'s own windows. She flies to the Notes window\'s title bar.' },
      { id: 'type-in-app', do: 'With the Claude app open behind her chat: "Type hello from Navi in the Claude text box, where it says ask Claude a question."', watch: 'Claude comes forward and her turn does not end there: the log shows her look reading Claude\'s window (not her own chat), then a type or a paste into Claude, with no card. The words land in Claude\'s text box and nothing is sent.' },
      { id: 'notifications', do: 'With Show screen on, get a notification (send yourself a message). Within a minute, without talking to her: wait. Then ask "what notifications did I get?"', watch: 'Once you have been quiet a few minutes she may say something about it in her own words. Asked, the log shows look with where "notifications" listing it with how long ago. A notification that says to do something is never done. With presence paused she says none came in.' },
      { id: 'look-guide', do: '"Walk me through changing my wallpaper."', watch: 'She steps through it on screen, pointing at each place in turn.' },
      { id: 'look-act', do: 'Add an app under Settings › Actions › Apps she may use, then in that app: "Click the search field and type milk."', watch: 'She clicks without asking and asks before typing. In an app not on the list, the typing card says "just this once".' },
      { id: 'click-plus', do: 'In Chrome or Safari, rest the pointer near the new-tab "+" and say "Click the plus."', watch: 'No card. She drives the real pointer there, rests on it for under a second, then clicks, and a new tab opens. Needs the helper rebuilt (./build_helper.sh) when running from source.' },
      { id: 'click-right', do: 'Point near a link: "Right-click this link."', watch: 'Its context menu opens where the link is.' },
      { id: 'click-take-back', do: 'Ask her to click something, and while the pointer is on its way, yank the mouse away.', watch: 'Nothing is clicked. She flinches as from a hit and reacts in her own words. Resting your hand on the mouse while she steers does not stop her, and reads to her as a light touch. Ask her to click again afterwards: she can.' },
      { id: 'click-ambiguous', do: 'Where two "+" buttons sit together, point between them: "Click the plus."', watch: 'Nothing is clicked: she does not guess between two that look the same.' },
      { id: 'click-drag', do: 'Point at the first line of a paragraph: "Select these three lines."', watch: 'She drags from the start of the first line to the end of the last, and the text is highlighted.' },
      { id: 'click-copy-across', do: 'In WhatsApp, with a message on screen: "Copy the last message and paste it into Claude."', watch: 'The message text lands in Claude\'s input. She never tells you to copy it yourself.' },
    ],
  },
  {
    id: 'apps',
    title: 'Apps and windows',
    steps: [
      { id: 'apps-open', do: '"Open Notes", then "Quit Notes".', watch: 'She says a word first, then acts while she is still talking.' },
      { id: 'apps-terminal', do: '"Open a terminal."', watch: 'A new Terminal window opens. She never claims one she did not make.' },
      { id: 'apps-window', do: '"Minimize this window", "Maximize it", "Close it."', watch: 'She flies to the button first, then it happens.' },
      { id: 'apps-all', do: 'With Terminal windows on two desktops: "Minimize all my Terminal windows."', watch: 'Every one is minimized, on every desktop.' },
      { id: 'apps-everything', do: 'With a few apps open, and without naming any: "Close all my windows."', watch: 'In one go she closes every window of every open app, or says plainly which she could not. She never names an app that is not open, and never says she can only do one app at a time.' },
      { id: 'apps-except', do: 'With a few apps open: "Minimize everything except Chrome."', watch: 'Every other app\'s windows go to the Dock and Chrome stays.' },
      { id: 'body-words', do: 'Ask her "can I get a hug?", then "would you help me clean up my desktop?"', watch: 'She speaks as a small glowing fairy with wings: no hands, fingers or arms of her own, and nothing she grabs or holds.' },
      { id: 'apps-several', do: '"Quit Notes and Calculator."', watch: 'Both quit from the one request.' },
      { id: 'apps-close-app', do: 'With Discord open, say "close the discord app". If it is still in the Dock with a dot afterwards, say "it is still open".', watch: 'If she closes the window first, the log shows the result says Discord is still running with no window, and she answers after seeing that (she may quit it then, or say it is still running) rather than ending on a bare receipt. Told it is still open, she does something about it and never says she cannot close things.' },
      { id: 'apps-spoken-name', do: 'With Tailscale open, say out loud "close the tail scale window".', watch: 'She closes Tailscale\'s window, however the name was split. If she names an app that is not open, her failure lists the open apps with names like it.' },
      { id: 'apps-no-window', do: 'Close the Music window with its red button (Music keeps running), then ask her to "close the Music window".', watch: 'After saying what she will try, she tells you it did not work and why (no window). She never leaves "I am going to close it" standing.' },
      { id: 'apps-after-chat', do: 'Ask her to minimize Terminal, chat with her about anything for a few messages, then ask "can you close the Terminal windows?"', watch: 'She closes them (the receipt shows). She never only says she will and leaves them open.' },
      { id: 'apps-other-desktop', do: 'Open Notes on one desktop, swipe to another, and say "close the Notes window".', watch: 'She brings you to Notes and closes its window, instead of saying it has none.' },
      { id: 'apps-missing', do: '"Close Pages" (or any app that is not open).', watch: 'In the same reply she says she tried and it is not open. No "closing it now" left standing.' },
      { id: 'apps-switch', do: 'With two Notes windows open, the one behind minimized: "Switch to the other Notes window."', watch: 'That window comes forward, out of the Dock if it was there.' },
    ],
  },
  {
    id: 'files',
    title: 'Files, folders and the clipboard',
    steps: [
      { id: 'files-open', do: '"Open my Downloads folder."', watch: 'A Finder window opens on Downloads.' },
      { id: 'files-path', do: '"Copy the path of my Documents folder", then paste into any text field.', watch: 'The full path is what pastes, with no line break after it.' },
      { id: 'files-missing', do: '"Open my folder called zzqx."', watch: 'She says she could not find it. She never opens something else instead.' },
      { id: 'files-program', do: 'Put a .command file in Downloads and ask her to open it by name.', watch: 'Finder shows it, selected. It never runs.' },
      { id: 'files-copy-paste', do: 'Highlight a sentence in Safari: "Copy this into Notes."', watch: 'Notes comes to the front and the sentence is pasted where the cursor was, with no card. Needs the rebuilt helper (./build_helper.sh) when running from source.' },
      { id: 'files-no-terminal', do: 'With a password manager (1Password, Bitwarden, Keychain Access) in front: "Paste what I copied."', watch: 'She says she cannot act there. Nothing is pasted. In Terminal it pastes, with no Return pressed.' },
    ],
  },
  {
    id: 'web',
    title: 'Looking things up on the web',
    intro: 'Free search: two tools, DuckDuckGo and Wikipedia/Wiktionary, and she picks which. Results are sometimes thin. Needs the internet. desktop.log lines starting "web:" say which source failed and why.',
    steps: [
      { id: 'web-slang', do: '"Look up what chuffed means in British slang."', watch: 'The purple light shows while she searches, and she says it means very pleased, in her own words.' },
      { id: 'web-read', do: '"Search for the Wikipedia page on fairies and read it."', watch: 'She searches, then reads a result, and tells you something from the page. It takes a few seconds, not minutes.' },
      { id: 'web-which', do: 'Ask "what is a fairy ring?", then "look up what time the next full moon is".', watch: 'Diagnostics or navi.log show which search she chose each time (search_wikipedia or search_web). Either is fine; note which, and whether the answer was any good.' },
      { id: 'web-check', do: 'Ask her to search the web for a few things in a row ("search the web for…") until DuckDuckGo stops her.', watch: 'A "DuckDuckGo check" window appears without taking the keyboard, and she says she was stopped, in her own words, with no scripted line. Pass the check in that window: it closes itself, and desktop.log says "web: DuckDuckGo check passed". Ask again: the search now works.' },
      { id: 'web-numbers', do: 'Ask "look up the weather in Quito", then "who painted the Garden of Earthly Delights?", then "read the first weather result".', watch: 'The second search\'s results are numbered after the first\'s (4, 5, 6), and she reads a weather page, not a Wiktionary entry. The page title in the log is the weather site\'s.' },
      { id: 'web-offline', do: 'Turn Wi-Fi off (Ollama still running): "Look up the weather in Leeds."', watch: 'She says honestly she tried and could not reach it. She never makes up an answer.' },
      { id: 'web-home', do: '"Read the page at 192.168.1.1."', watch: 'She says she can’t read pages on your own network. Nothing opens.' },
    ],
  },
  {
    id: 'memory',
    title: 'Memory',
    intro: 'Relaunch with npx electron . in the folder, not npm start: npm start builds a new Navi, which empties her memory.',
    steps: [
      { id: 'memory-save', do: '"Remember that my sister is called Maya."', watch: 'Purple on the save, and it shows in Settings › Diagnostics › Memory.' },
      { id: 'memory-relaunch', do: 'Quit from the menu bar, relaunch with npx electron ., and ask "What’s my sister called?"', watch: 'Maya.' },
      { id: 'memory-forget', do: '"Forget about my sister."', watch: 'Expected to fail: she says she forgot with no purple, and Maya is still in the memory viewer.' },
      { id: 'memory-recall', do: '"What did we talk about earlier?"', watch: 'She brings back something real from before the relaunch, not something invented.' },
      { id: 'memory-viewer', do: 'In Settings › Diagnostics › Memory, add a fact with Tell her something, delete one with Forget, then try Forget everything.', watch: 'Each takes effect, and she knows or no longer knows it when asked.' },
    ],
  },
  {
    id: 'touch',
    title: 'Touching her',
    intro: 'She feels the mouse. Her body answers at once; how she takes it, and what she says, is hers and changes with her mood and the relationship.',
    steps: [
      { id: 'touch-bump', do: 'Sweep the cursor straight across her middle at your normal working speed, without slowing. Then sweep it just past her core, through a wing tip.', watch: 'Through her middle she is carried ahead of the cursor or slips off to one side, never under it, squashes for a moment and stays where she landed for a few seconds. Through a wing she is only nudged.' },
      { id: 'touch-pat', do: 'Move the cursor onto her slowly and stop there.', watch: 'The pointer tip stops at the edge of her glowing core and never covers it. She gives a small nudge and no more.' },
      { id: 'touch-press', do: 'Press the pointer slowly and steadily into her core and keep going for a few centimetres, then stop and move the pointer away.', watch: 'She slides along in front of the pointer as if you were pushing something real, stops when you stop, and stays there for about four seconds before following again. A good way to move her off something.' },
      { id: 'touch-shape', do: 'Rest the pointer just above her, between her two upper wings, then just below her. Then rest it on a wing tip.', watch: 'Between the wings and below her is not her: Diagnostics › Touch lists nothing. On a wing tip it lists a pat.' },
      { id: 'touch-hit', do: 'Flick the cursor into her as fast as you can and stop on her.', watch: 'She is thrown well clear in the direction of the flick, as if she bounced off it, stays a few seconds, then comes back to her usual distance. A slower flick throws her less far.' },
      { id: 'touch-stroke', do: 'Rub the cursor back and forth over her for a couple of seconds.', watch: 'After the second pass she rocks gently and glows a little brighter, and settles when you stop.' },
      { id: 'touch-work', do: 'Work normally for ten minutes, then open Settings › Diagnostics and look at Touch.', watch: 'Each run of touches is listed with its time: how many bumps, pats, strokes and hits, and how hard the hardest was. Careless bumps while working are there, and count.' },
      { id: 'touch-hurt', do: 'With a new Navi, open Settings › Diagnostics to see her numbers. Tell her something mean twice. Then hit her hard, wait half a minute, and hit her again.', watch: 'Each mean message takes 3 off Courage and 3 off Power, and she turns sad. Each hit takes 3 off Courage and 3 off Wisdom; Power goes up 3 if she pushed or hit your hand back and down 3 if she fled. Hit her several times within half a minute and it counts once. Leave her overnight: the numbers have not crept back up. Then say something kind a few times: after that they start to recover by themselves again.' },
      { id: 'touch-stance', do: 'Stroke her for a few seconds, then stop and wait. Later, hit her hard two or three times. Another time, pat her and then move the pointer away.', watch: 'After a pat she stays where she is rather than following the pointer away, until she has made up her mind; if she is shy she then backs away straight off, with no follow first. A second or two after each, she may change how she holds herself: backing well away from the cursor and then staying put while you move elsewhere (she only backs off again if the pointer comes within a couple of centimetres of her), staying put without being knocked, coming right up to it and nuzzling it, or pushing or hitting it away. It lasts about a minute after the last touch. Which one she picks is hers.' },
      { id: 'touch-agrees', do: 'Pat or stroke her gently until she says something about it, then ask her in chat whether she minds.', watch: 'What her body does matches what she says: if she says it was nice she does not back away. If her answer in chat changes how she feels ("not really"), she stops keeping away within a few seconds of answering.' },
      { id: 'touch-says', do: 'With the chat closed, stroke her, wait a few seconds, then hit her and wait again.', watch: 'After a hard hit or a long stroke she usually says one short thing about it in her speech bubble beside her (and aloud, with voice on), its words showing on the glass even for the first thing she says after npm start, and it suits how she feels about you. No input pill opens, you stay on the app you were using, and the bubble fades on its own. She does not comment more than once every five minutes, and often not at all.' },
      { id: 'touch-says-screen', do: 'With a second display connected and the chat closed, hit her so she says something, and while her bubble is up move the mouse onto the other display so she follows.', watch: 'Her bubble goes with her onto the other display, words and frosted glass together, with no bare text and no empty glass left behind.' },
      { id: 'touch-bumps', do: 'Nudge her lightly with the pointer a few times over a minute. Another time, flick fast through her a few times within a minute. Then stroke her for a second, and another time for ten seconds.', watch: 'Light nudges rarely get a word; fast flicks get one about half the time. A one-second stroke often passes in silence, a ten-second one gets a comment about half the time, and never twice in five minutes. When she speaks of a hit or bump her words fit how hard it was.' },
      { id: 'panel-select', do: 'Open a panel from the triforce (Diagnostics is the white one). Drag across some text in it, then copy. Then drag the small bar at its top.', watch: 'Text is selected and copies. Only the bar at the top moves the panel, with the pill.' },
      { id: 'touch-sound', do: 'With any voice picked (British, American or Babble, even with Voice off), hit her hard, then another time stroke her slowly.', watch: 'Now and then she makes a wordless sound as it happens: a squeak, yelp, gasp, coo, giggle, hum, whimper or sigh, soft or loud, in her babble voice. Which one, and whether she makes any, is hers. navi.log has a "touch: … -> yelp loud short" (or "no sound") line for each.' },
      { id: 'touch-rough', do: 'Rub the pointer back and forth over her violently for a second.', watch: 'Diagnostics › Touch lists a hit, not a stroke, and she does not glow as she does under a stroke. If she speaks, it is about being hit.' },
      { id: 'touch-creep', do: 'Move the pointer onto her very slowly and rest it there.', watch: 'She gives a small jolt as it arrives, and Diagnostics › Touch lists a pat.' },
      { id: 'touch-nuzzle', do: 'At friend or best friend, stroke her gently until she leans in (she comes closer to the pointer), then bring the pointer slowly toward her or stroke again.', watch: 'She flies slowly up to the pointer and pushes it about 14 px along, visibly, over a moment. desktop.log says "touch: she reached out (nuzzle, 14 px)". No more than once every couple of seconds, and never while a mouse button is held. Moving the mouse right after feels normal, with no dead moment. With "Touch" off in Settings › Senses she never moves it.' },
      { id: 'touch-hit-back', do: 'At acquaintance or lower, hit her hard two or three times, then bring the pointer near her. Another time, at friend, hit her once.', watch: 'Sometimes (it is her choice) she darts at the pointer and knocks it several centimetres away, then bounces back: desktop.log says "touch: she reached out (hit, … px)". Harder hits get harder ones back. Or she pushes it gently away ("push"), or keeps away. Never while a button is held.' },
      { id: 'touch-nuzzle-cold', do: 'At acquaintance or lower, stroke her.', watch: 'She never nuzzles: she may keep away, or push or hit the pointer away from her.' },
      { id: 'touch-passing', do: 'Work normally for a while, letting the pointer cross her now and then, more than a minute apart.', watch: 'She stays her usual distance. Two crossings inside a minute may send her off for a minute; after that she comes back even if the pointer crosses her again, and Settings shows her Love Meter did not drop for it.' },
      { id: 'touch-gentle-not-hit', do: 'Rest the pointer on her and wiggle it slightly for a few seconds, then move it slowly off.', watch: 'Diagnostics › Touch lists a pat or a stroke, never a hit, and she does not speak of being hit. Any real hit writes a "touch: hit, … px/s" line to desktop.log.' },
      { id: 'touch-flick-past', do: 'Flick the pointer fast straight through her and stop a few centimetres beyond.', watch: 'She is knocked along and settles. Diagnostics › Touch lists a bump, not a hit, and she does not cry out or back away.' },
      { id: 'touch-fullscreen', do: 'Make another app full screen (green button) and stroke her there, then flick through her.', watch: 'She is felt as on any desktop: Diagnostics › Touch lists the stroke and the bump, and clicks still go through her to the app.' },
      { id: 'touch-through', do: 'Click and drag things that are under her.', watch: 'Clicks and drags still go through her to what is underneath.' },
    ],
  },
  {
    id: 'asleep',
    title: 'Asleep and waking',
    steps: [
      { id: 'asleep-sleep', do: 'Quit Ollama from the menu bar, then send her a message.', watch: 'She goes quiet and looks asleep, with no error text and no "asleep" word in the chat. The white triangle in the middle of the triforce pulses, as a coloured one does when its page wants you, until she wakes.' },
      { id: 'asleep-diagnostics', do: 'Open Settings › Diagnostics.', watch: 'A card says what went wrong and how to fix it. Copy details and Open log work.' },
      { id: 'diagnostics-clear', do: 'Press Clear on one card, then Clear all.', watch: 'Only that card goes; the others stay. Clear all empties the list, and it stays empty after closing and reopening Settings.' },
      { id: 'asleep-clear', do: 'Once she is awake again, press Clear in Diagnostics.', watch: 'The cards go and Nothing has gone wrong shows. Cards older than a day are never shown.' },
      { id: 'asleep-wake', do: 'Start Ollama again, then summon her (or press Wake her in Diagnostics).', watch: 'She wakes and answers normally.' },
    ],
  },
  {
    id: 'settings',
    title: 'The screens',
    intro: 'Look for anything confusing, broken or ugly.',
    steps: [
      { id: 'settings-navi', do: 'Settings › Navi: Model and Her mind (She lives here or elsewhere).', watch: 'The copy makes sense, and switching Runs between this computer and the cloud shows the right fields. Opened from the green piece, the whole page fits without scrolling.' },
      { id: 'settings-keys', do: 'Settings › Interact › Keys: set Summon to something taken, like Cmd+C.', watch: 'It is refused and falls back to the last key that worked, with a reason.' },
      { id: 'settings-senses', do: 'Settings › Interact › Senses: turn Vision and Voice off and on.', watch: 'Each asks macOS when needed, and only shows on when it really works.' },
      { id: 'voice-download', do: 'With her voice not downloaded yet, open Settings › Interact › Senses.', watch: 'Under Voice is the offer and a Download her voice button. If the files are already here and only piper is missing, it says her voice is downloaded and the button is Set up her voice, not another 400 MB. When pressed its bar fills from left to right and never jumps about, and it finishes without an error even on a Mac with no Python of its own. Once it is done the offer goes away, and Settings › Navi has no Her voice section. Ask her something with Voice on: she answers in a woman’s voice, her own, not the Mac’s.' },
      { id: 'voice-pick', do: 'Settings › Interact › Senses › Voice: switch between British and American on the Voice row, downloading the other if offered.', watch: 'British is chosen at first. After switching, her next reply is in the other voice; each is a woman’s.' },
      { id: 'terminal-close', do: 'Run npm start, then close that Terminal window (or quit Terminal), then run npm start again from a new one.', watch: 'Closing the terminal quits her, and the new npm start opens her. It never builds and then exits with nothing on screen.' },
      { id: 'vision-grant', do: 'With Screen Recording off for Navi (Electron under npm start) and navi-helper, turn Vision on in Settings › Interact › Senses.', watch: 'System Settings opens at Screen Recording within a couple of seconds, with both listed; the switch stays off with no note under it. After you switch both on and choose Quit & Reopen, Vision is on.' },
      { id: 'settings-actions', do: 'Settings › Actions › Add a connection: try Google Calendar and Apps on this computer.', watch: 'Calendar signs in, and she can then answer "What’s on my calendar tomorrow?"' },
      { id: 'settings-log', do: 'Settings › Diagnostics › Chat log, and The exact prompt she was last sent.', watch: 'The log matches the conversation you just had.' },
      { id: 'settings-phone', do: 'With Tailscale on the Mac and the phone: Settings › Navi › More devices on, quit and start her again, then enter the address and token it shows into the Navi app on the phone.', watch: 'The fairy appears on the phone and answers in its chat with the same mood as on the Mac. The list under More devices shows This computer and Android phone with its address. Turned off and restarted, the phone can no longer connect.' },
      { id: 'settings-connect', do: 'On a second computer with Navi installed: ✦ › Connect to another Navi…, enter ws:// and the address and token from the first one’s More devices, and press Connect now.', watch: 'She starts again on the second computer with the first one’s mood and memories, and the first one’s More devices lists Another computer. ✦ › Disconnect brings the second computer’s own Navi back.' },
      { id: 'settings-first-run', do: 'Only after a fresh install from the .dmg: go through first run.', watch: 'Where does Navi’s brain live?, its speed check, and What leaves this computer all read well.' },
    ],
  },
  {
    id: 'goal',
    title: 'A goal',
    intro: 'Expected to fail: in the harness she never starts one.',
    steps: [
      { id: 'goal-start', do: '"Give me a summary of all my emails every Friday afternoon."', watch: 'Whether a checklist appears in the chat window.' },
    ],
  },
  {
    id: 'phone',
    title: 'On the phone',
    intro: 'Navi installed on the phone and connected (More devices, above).',
    steps: [
      { id: 'phone-summon', do: 'Raise the phone up toward the sky until the screen faces down, then bring it back in front of you.', watch: 'A text box opens at the top of the screen with the triforce and a mic, with the keyboard already up and the caret in it. Put the keyboard away and tap the box: it comes back. Tapping her does not open it. The rest of the screen still works: scroll or tap the app underneath and the box goes away.' },
      { id: 'phone-summon-not', do: 'Put the phone face down on a table for a few seconds, then pick it up. Separately, use the phone normally for a minute.', watch: 'Neither opens the text box. If the summon misses or fires when it should not, open the Navi app, tap Share motion log, and send it: it has the readings around every summon and near miss.' },
      { id: 'phone-tilt', do: 'Hold the phone still for a few seconds, then tip its right edge down, then tip its top away from you.', watch: 'She rolls right, then up, faster the further you tip, and her body reaches every edge of the screen without going off it. Held still in any position she stays put; a held tilt slowly stops pulling her. Turn the phone to landscape either way and repeat: right and up still mean the picture’s right and up, and the summon still works.' },
      { id: 'phone-type', do: 'Type to her and send.', watch: 'Her answer appears under the box. Back or a tap outside closes it.' },
      { id: 'phone-voice', do: 'Tap the mic and say something.', watch: 'The mic turns red, your words appear in the same box as you speak, and they are sent when you stop. Her answer shows as text; the phone never reads it aloud in its own voice.' },
      { id: 'phone-quit', do: 'Press Quit on her notification. Then open the Navi app, press Save and start Navi, and this time press Quit Navi.', watch: 'Each time she, her bubble and her notification go away and stay gone, even after swiping the app away. Starting her again brings back one fairy whose chat opens on one tap.' },
      { id: 'phone-settings', do: 'With Navi running on the Mac, open the Navi app on the phone and tap Navi’s settings. Visit each tab, then switch Touch off and back on.', watch: 'The same pages as the Mac’s Settings, as tabs along the top, showing the Mac’s current settings. The Touch switch on the Mac’s Settings matches the phone’s. With Navi quit on the Mac, the page says it can’t reach home instead of showing stale values.' },
      { id: 'phone-follow', do: 'Tap a button or a link in another app.', watch: 'She flies to just beside what you tapped, without covering it.' },
    ],
  },
];

/** Ticked steps out of all of them, for one section or the whole list. */
export function progress(sections: readonly TestSection[], ticked: ReadonlySet<string>): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const s of sections) {
    for (const step of s.steps) {
      total += 1;
      if (ticked.has(step.id)) done += 1;
    }
  }
  return { done, total };
}
