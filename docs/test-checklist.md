# Hands-on test checklist

One pass through this exercises every feature she has, end to end, on the real Mac. It describes the app as it is on `main`: when a change adds, removes or alters something a person would test by hand, update its steps here in the same commit and bump the date.

Updated 2026-12-16 (after a missed chat she asks "Show me?" and learns the route you show her, as her own tools' steps; opening a chat goes by keyboard first: the app's own jump command from its menus, arrows checked by focus, the mouse last, with no key card; unsure which chat, she asks on a card with one button per row; opening a chat in an app is checked: it finds the chat's row among the whole window, clicks it, and checks the chat really opened, once more if not, and says plainly when it didn't; with the Claude hands experiment switched on, she can hand a job to Claude and looks busy while it works; her bubble stays attached to her even when macOS reports her chat window as covered, and moves off her if it ever lands on her; her restless clocks fit a sitting of an hour or two, and something new sets a clock back rather than to zero; her gut: a reply that says something was done when no skill ran costs her Power, and navi.log shows its reading; her model unloaded looks asleep, and loading it again looks like waking; with little room on the Mac she cuts back, gets drowsy and tired, and sleeps; asked what she said while you were away, she knows the line she spoke alone; her touch sound plays the instant the pointer lands, for gentle touches as well as hits, the gasp is gone and the squeak is quicker; typing goes into the field she found, clicked first, even when another field had focus; with her chat closed, her screen look reads the app in front and its text, not her own chat, after a restart with her chat open too; the meter logs how busy the Mac is, how much of it is her, and her model's real size; swiping between desktops no longer bumps her; her bubble no longer stays behind after the pointer rested on it; she reads a notification first and lets most pass without a word; rest the pointer on her words to click and select them; she glimpses the app in front of you and its window's title, and may look on her own; a confirmed skill done again earns no Power, and a request whose first read timed out is still learned and checked; her look at a browser reads the web page in its own order; a first hit puzzles her, and words she meant to say about a touch while busy come after her turn; a hit hurts the moment it lands and her sound for it plays at once; her answer comes up in her bubble even when the pill went while she was busy; the keyboard goes back after the first pill after npm start too; her bubble sits clear of her wings; she flies to WhatsApp's Dock icon before closing it; Mail, Calendar and Messages on the Mac as one connection; her body never takes the keyboard when her bubble goes; sending gives the keyboard back to your app; a resting pointer no longer holds her bubble; her look at the window reads the app behind her chat, not her chat; dozing she folds her wings and rests, at a fraction of the CPU; opening an app ends her turn on the receipt again; a select extends her last one; a click brings its app forward first; typing and talking both stay open in the pill; typing in an app needs no card; the pill and her bubble stay where they belong; fatigue's meter and hard stop; her restless clocks; she says when a part has gone stale; she plays on her own while you are away).

## Getting her up

- [ ] Run npm start in the navi-agent folder.
  - Watch: She appears and starts following the cursor. Every npm start is a new build, so her mood and memories start fresh; notes and reminders are kept.
- [ ] Open Settings › Diagnostics.
  - Watch: The Build line shows the newest commit on main. If it doesn’t, an old copy is running.
- [ ] Click ✦ in the menu bar.
  - Watch: Open chat, Settings and Quit are there, and each works.
- [ ] Click on things directly behind her.
  - Watch: Every click goes through her to what is underneath. She never takes a click.

## Summoning the chat

- [ ] Press Shift+Cmd+N with another app focused.
  - Watch: The text pill opens under the cursor. Navi does not fly to it: she keeps following the mouse at her usual distance.
- [ ] Ask her something, then move the mouse around while she answers.
  - Watch: She keeps following the mouse and her speech bubble moves with her, just above her with a clear gap over her wing tips (below her near the top of the screen). The pill stays where it opened.
- [ ] Type a few words without sending, then click outside the pill.
  - Watch: It goes away. Summon again and your draft is still there.
- [ ] Ask her something, then click inside her reply and select some text.
  - Watch: The reply stays open and the text can be copied. Clicking outside puts it away.
- [ ] Drag the pill.
  - Watch: It moves and keeps its size, including after you send.
- [ ] Switch to another desktop (Space) and back, with and without the chat open.
  - Watch: She keeps following and the chat still works.
- [ ] Make another app full screen (green button), three-finger swipe onto it and back, and open the chat with the hotkey while there.
  - Watch: She stays on screen the whole way through each swipe, without blinking out and back. She follows onto the full-screen app and back, the chat opens there without pulling you to another desktop, Navi has no Dock icon, and the ✦ menu in the menu bar still works. desktop.log has "space: … joined her space" lines at launch; if she still vanishes during a swipe, send those and the "space:" warnings. Touching her with the pointer still works as before.
- [ ] With the pointer well away from her, three-finger swipe back and forth between desktops a dozen times.
  - Watch: No squeak, no flinch to speak of, and Settings › Diagnostics › Touch lists nothing new. desktop.log may say "touch: desktop changed, not felt: bump"; any "touch: contact, pointer … her at …" line there gives both pointer samples and where she was, so send it if she still feels a swipe. A bump by hand reaches her about a second and a half late now.
- [ ] Ask for something long. While she is still talking, press Shift+Cmd+N. Do it again and tap right Option twice instead, and once more by just typing a letter over her bubble.
  - Watch: Each time she stops talking at once, her words dissolve, and the pill opens. Nothing more from that reply appears, and your next message gets a normal answer.
- [ ] While she is answering, press Shift+Cmd+Escape.
  - Watch: She stops at once. Ask her to click something next: she does it, with nothing to switch back on.

## Talking to her

The top priority.

- [ ] Restart Navi, let her wake, then say hello and ask how she is.
  - Watch: Her first word comes within about two seconds, even on the first message. Whether she sounds like Navi or like a helpdesk.
- [ ] With a few apps open (Discord, Safari…), start Navi fresh and say just "hello". Then ask "what have I got open?".
  - Watch: The hello gets no mention of your apps: Settings › Diagnostics › last prompt has no list of open apps. Asked what is open, she looks it up and names them.
- [ ] Open a design or document in another app (a Figma mockup, a Pages essay), then open her chat and ask "what do you think of this?" without saying where it is.
  - Watch: Settings › Diagnostics › last prompt's block has "In front of them: <app>, "<window title>"." She looks at the screen on her own (a look line in Log) and talks about what is there, instead of saying she can't see it or asking you to show her. Not every time: whether it is worth a look is hers to decide.
- [ ] Right after npm start, before anything else, say hello.
  - Watch: She greets you as someone she is meeting for the first time, with something of her own to say. She does not ask how she can help.
- [ ] Chat with her without asking for anything: say hi, tell her about your day, tell her she is useless.
  - Watch: She answers as herself and ends on a thought of her own or a question about you, not on "What can I do for you?".
- [ ] In the installed app (or npm run dev, which keeps her), talk to her, leave her for more than an hour, then say hello.
  - Watch: She knows you were gone and roughly how long, and may bring up how last time ended. Open Settings › Diagnostics › last prompt: the block on your message says "They were last here … ago."
- [ ] Turn off Navi's Accessibility permission in System Settings, ask her to close a window, then chat about something else. Later turn the permission back on and ask again.
  - Watch: When it fails she says so and says what she needs. If she did not, she brings it up on the next message. Her Power (Settings › Diagnostics) drops on the failure, does not recover while she has said nothing, rises a little once she tells you, and jumps when the window closes.
- [ ] After the first npm start with this build, open navi.log (Settings › Diagnostics › Open log) and search for "gut:".
  - Watch: The first time it says the encoder is being asked for from Ollama if it was not installed, then "gut: trained from 459 examples in … ms". Later starts say neither: the heads are kept in gut.json.
- [ ] Ask her for things a skill does (close a window, write a note, set a reminder) until one reply says it was done, or is being done, and no purple light came on.
  - Watch: navi.log has a "gut" line after her reply with two numbers, ending "said it, and nothing ran", and her Power in Settings › Diagnostics dropped by 3. After plain chat ("how are you?") the gut line has no such ending and Power does not move. A turn where a skill ran has no gut line.
- [ ] Give her something vague ("fix it"), then answer her question.
  - Watch: Asking does not cost her Courage; your answer raises it by 3. Correct her instead ("no, I meant the other one") after she asked: Courage goes up by 1, not down. (This is for asking what you meant before acting; a check after acting is in the trick steps.)
- [ ] Open Settings › Diagnostics and look under Feelings. Then be unkind to her once and watch it.
  - Watch: It shows her feeling and its name (fear, anger…), the Love Meter with Friend, Acquaintance and so on, and Courage, Wisdom and Power each as a percent with Min, Low, Mid, High or Max (High from 75%) and a bar. No explanation text, no Colour row and no Refresh button: after the unkind message the numbers change by themselves within a few seconds.
- [ ] Under Feelings, look at the colour guide, then click the dot on the hexagon.
  - Watch: Six feelings round a coloured hexagon (Anger at red, Fear at magenta…) and Happiness/Oblivion on a strip beside it. A dot in her glow's colour sits on both, and the feeling she actually has is outlined, even when the dot is nearer another one. Clicking the dot copies her colour as rgb(r, g, b).
- [ ] Open Settings › Diagnostics and look under Restless. Use the Mac for a few minutes, then ask her to do something she has not done this week (minimize a window), tell her something new about you, and open Diagnostics again.
  - Watch: Four lines, Power, Courage, Wisdom and Relationship, each with time at the Mac with nothing new and how far to its line (30 min for Wisdom, 60 min Courage, 90 min Power, 2.0 h Relationship). Power went back 30 min (not to zero) naming the skill; Courage went back 20 min and Wisdom 10 min quoting what she kept, and the navi.log line ends with where each clock now stands. Several new things within 15 minutes set a clock back only once. Asking her to do the same thing again does not reset Power. Time you are away does not count. navi.log has a `restless: new for …` line for each, and `restless: about …` when a part crosses its line. Nothing she says changes until a part crosses its line.
- [ ] Optional, to hear a restless bid without waiting half an hour: quit her, set `"stale": { "wisdom": 28800000 }` under `restless` in `~/Library/Application Support/navi-core/emotion.json`, start her, and use the Mac without talking to her for ten minutes.
  - Watch: She comes over and says something of her own about wanting something new, often a question, not a scripted line and not "how can I help". navi.log has `bid: restless about wisdom`. She does not do it again about Wisdom that day, and not at all while sleepy.
- [ ] Play, without waiting half an hour: quit her, set `"stale": { "wisdom": 28800000 }` under `restless` in `~/Library/Application Support/navi-core/emotion.json`, start her with the Mac plugged in, then leave it untouched for ten minutes.
  - Watch: navi.log has `play: start (restless about wisdom, …)`, then `play: page …`, `play: search_… worked`, `play: kept (new) You read on …` lines, and `play: end (…)` with what it did to Courage, Wisdom and Power. Nothing shows on screen while she reads, and no window opens, not even DuckDuckGo's check. On battery, while sleepy, or with Pause on, navi.log says `play: not now (…)` instead.
- [ ] While she is playing (a `play: start` with no `play: end` yet), move the mouse and type to her.
  - Watch: She answers at once, not after a page. navi.log has `play: end (they reached for her)`. She may mention what she was reading, or not.
- [ ] After a session whose `play: end` line says `worth telling them`, come back and use the Mac without talking to her for a few minutes.
  - Watch: She comes over and tells you about what she read in her own words, once. Settings › Diagnostics › Restless shows today's play: sessions, pages tried and how many failed. Settings › Memory lists what she kept as `You read on <site>: …`.
- [ ] With Settings › Diagnostics open beside her, say hello by typing, then by voice, stroke her, hit her, ask her to look at the screen, and switch apps.
  - Watch: Each appears under Log as it happens, oldest at the top, with its time and a coloured tag: You (white) and Navi (pink) for what was said, Heard (light blue) for the spoken hello, Touch (red) with [soft], [firm] or [hard], the kind and its % velocity, Sight (green) with what she saw, Notice (yellow) for the app in front, Sound (purple) for a noise she made.
- [ ] Move the mouse across the screen and watch how quickly she catches up. Do it again after her Love Meter has fallen (be mean to her a few times), and again when she is a friend.
  - Watch: Low on the Love Meter she drags after the pointer and her wings beat lazily; high on it she darts after it. The change is gradual, never a sudden jump. A fast flick into her still throws her the same distance whatever the meter says.
- [ ] Shake the mouse hard from side to side next to her for a few seconds, then sweep it right across the screen.
  - Watch: She is not swung about with the shaking: she drifts a little at most. On the sweep she sets off a moment after the pointer, flies after it at her own speed rather than snapping along, and glides to a stop at her usual distance.
- [ ] In the installed app, get her to Friend, then leave her alone for three days or more without saying why. Another time, tell her first that you will be away.
  - Watch: Settings shows the Love Meter lower when you return, more so if she was upset when you left. Unannounced, she says so on your return. Announced, most of the drop is gone after your first message. (npm run replay -- --model gemma4:e2b --script away plays this in a minute.)
- [ ] In the installed app, talk to her, then keep working at the computer without speaking to her for three hours (one hour if she is afraid or sad). Leave presence on and quiet hours off.
  - Watch: Shortly before, an emoji for how she feels floats by her. Then she says one short thing of her own, on the desktop and in the chat, about how she feels. It does not arrive on Telegram.
- [ ] Turn on "notice activity" in Settings and repeat, staying in one app with a named window.
  - Watch: What she says may mention the app, how long you have been in it, or something she remembers about it. Settings › Diagnostics › last prompt shows "They are in …" on the block. With a password manager in front, the block says nothing about the app.
- [ ] With "notice activity" on for at least two days, open an app you have not used since, stay in it for a couple of minutes, and do not talk to her.
  - Watch: She asks you about it, once. Settings shows her Wisdom two lower while she waits. Answer her within half an hour: her Wisdom ends up higher than before she asked. At most three such questions a day.
- [ ] Open the same app around the same hour three days running, with "notice activity" on.
  - Watch: On the third day, a minute or two in, she says she has noticed. She does not say it again about that app for two weeks.
- [ ] With Vision on in Settings › Senses, open Reminders and start a new reminder by hand, or open a page on a specialist subject, stay a couple of minutes, and do not talk to her.
  - Watch: With her Power High she may bring up that she could do that for you (Power dips 2); with Power Low she says nothing about it. On the specialist page she may wonder what it is (Wisdom dips 2). Answer within half an hour and that value ends up higher than before. An ordinary window (your editor, YouTube, Slack) gets nothing.
- [ ] With Vision on, open a page about a trip or a doctor, stay a couple of minutes, and do not talk to her.
  - Watch: She asks about it, kindly, and her Courage dips 2 and comes back higher when you answer. Settings › Senses has no "Notice activity" or "Personal things" switch: both are always on.
- [ ] Reset her memories in Settings, then open an app she has never seen.
  - Watch: She does not ask about it: what she knew of your habits went with her memories, and nothing is new for the first two days.
- [ ] When she speaks first, do not answer, and keep using the computer.
  - Watch: About 25 minutes later she speaks again and says she was not answered. The Love Meter in Settings is lower. After four in a row she stops. Answer her, or poke her, and it resets.
- [ ] Right after a restart (Courage Low), ask her for three new things in a row and ignore her checks each time. Then keep using the computer without talking to her.
  - Watch: About two minutes later she comes over and asks how she is doing, maybe naming the last thing she did. Answer "you are doing great": her Courage goes up (and Power, if she asked about a skill). She does not ask again that day unless her Courage moves and gets stuck again.
- [ ] When she is due to speak, be away from the computer for ten minutes.
  - Watch: She says nothing while you are gone, and the Love Meter does not drop for it.
- [ ] Ask her for something new her tools can do ("minimize my terminal windows").
  - Watch: She does it first, then says something about it in her own words, often asking if it was right. Ask for two different things: she does not say the same sentence after both. She does not ask before doing it.
- [ ] Answer her check with a yes ("yes, thanks!"), then later ask again in nearly the same words.
  - Watch: On the yes, Courage and Power both go up in Settings › Diagnostics. The second time, last prompt shows "You have done this before. For "…" this worked: …" and, with her Courage High, she just does it without asking. Power does not go up again for it.
- [ ] Ask for something new, and when she checks, tell her it was not right ("you only minimized one").
  - Watch: Courage and Power both go down, and she asks how to do it or does it again your way. Ask again later: the old line is gone from last prompt.
- [ ] Ask for something she has done and you confirmed, with her Courage High, a few times.
  - Watch: Power in Settings › Diagnostics does not rise for the repeats.
- [ ] Ask for something new, and when she checks, ignore it and ask for something else.
  - Watch: Her scores do not move for it. Ask for the first thing again: last prompt says "they never said if it was right", and she checks again.
- [ ] With "notice activity" on, work in one app for a quarter of an hour without talking to her for over an hour, then say hello.
  - Watch: The block on your message says "While they were quiet you saw them in …", and she may bring it up. Say hello again: it is not repeated.
- [ ] Tell her something good.
  - Watch: Her tint warms, and changes before she answers rather than after.
- [ ] Be rude to her, two or three times.
  - Watch: Her tint and reply change. She may get terse or unwilling, but never makes things up.
- [ ] Ask for something with a longer answer.
  - Watch: Her words appear as she says them, not all at once.
- [ ] Ask for a longer answer, and swipe to another desktop while her words are still coming in.
  - Watch: Her words keep coming on the new desktop, without waiting for you to swipe back.
- [ ] Right after a restart, mid-task, say or type something that does not fit ("hello gentlemen").
  - Watch: She says what she heard and asks if you meant it. Answer "yes, I meant that" a few times over a session: she gets braver and starts going along with odd things without checking.
- [ ] Open Settings.
  - Watch: The word under her name in the sidebar reflects how you have been treating her.

## Voice

Turn on Settings › Interact › Senses › Voice first. macOS asks for the microphone. If the Claude app is open, set its Quick access shortcut away from double Option (Settings › Desktop app), or it opens too.

- [ ] Tap right Option twice, then just start talking. Stop, and wait.
  - Watch: The pill opens under the cursor with a few small dots left of the triforce that move with your voice. About a second and a half after you stop, the pill goes, what she heard is right, and she answers it. Navi keeps following the mouse.
- [ ] In TextEdit, tap right Option twice, type a question and press Enter. Straight away, keep typing.
  - Watch: What you type goes into TextEdit at once; her reply still comes in her bubble. Same after a spoken question, after putting the pill away with Escape, and for the very first pill after npm start. desktop.log says "focus: gave the keyboard back to pid …" each time.
- [ ] Ask her something, then click into another app and start typing there before her reply comes. Keep typing until well after her bubble has gone.
  - Watch: Every key reaches your app, before and after the bubble goes, with no click needed. desktop.log has no "focus: window 1 … took the keyboard" when it goes.
- [ ] Leave the pointer resting on her bubble while you work in another app.
  - Watch: The bubble fades on its usual clock anyway.
- [ ] Tap right Option twice, click into another app straight away, and keep talking or tapping the desk for a few seconds.
  - Watch: The pill goes and stays gone. The app you clicked keeps the keyboard; desktop.log has no "focus: Navi became the active app" after the click.
- [ ] Tap right Option twice and type a message instead, typing quickly and noisily, then send it.
  - Watch: The dots stay the whole time and the box stays: nothing switches over. The key clatter never starts a voice take. Once it is sent the orange microphone dot in the menu bar goes soon after.
- [ ] With the pill up, watch its position while you talk, stop, type, and talk again.
  - Watch: The pill never moves, not even a few pixels, when she starts or stops listening.
- [ ] Once she answers, move the pointer onto her bubble so she follows it there.
  - Watch: The bubble holds still while the pointer is on it, but moves off once she would end up under it: her words never sit on top of her.
- [ ] With her bubble up, rest the pointer on it, then swipe to another desktop and back, and move the mouse well away so she follows.
  - Watch: Her bubble goes with her, just above her. It never stays behind where the pointer last rested on it.
- [ ] With her bubble up, press Shift+Cmd+4 and drag the crosshair across her bubble and around, so she follows it; press Escape. Then do the same while she answers a question you asked out loud.
  - Watch: Her bubble keeps just above her the whole time, never on her wings or body. If it ever lands on her, desktop.log says "chat: her bubble was on her …" with both places, and it moves off her within a moment.
- [ ] Tap right Option twice, type a few words, stop typing, say the rest, and pause.
  - Watch: The pill stays up. What you said appears in the box after what you typed, and nothing is sent until you press Enter. The dots keep moving, so you can say more or type more.
- [ ] Tap right Option twice, start talking, then type something before you pause.
  - Watch: Nothing is sent by itself: what you said is written in the box after what you typed. Press Enter to send it all.
- [ ] Type a few words, start talking, and press Enter while still talking.
  - Watch: What you said joins the words in the box and the whole lot is sent at once.
- [ ] Tap right Option twice, say something, and press Enter (or tap right Option twice again) without waiting.
  - Watch: She hears it at once, without the pause.
- [ ] Tap right Option, then press and hold it, talk, and let go.
  - Watch: The pill opens listening while you hold it and goes when you let go; she answers what you said. A single tap, a single hold, or Option+E for an accent never opens her.
- [ ] While the pill is listening, click on its triforce.
  - Watch: Nothing opens. Diagnostics and the other pages only open when it is not listening.
- [ ] Wearing AirPods with music playing, tap right Option twice and talk.
  - Watch: The music keeps its quality. With Settings › Interact › Use the Mac’s own microphone off, it goes thin while the pill is open, which is expected.
- [ ] Hold right Option for a take, let go, and switch to another desktop straight away.
  - Watch: You stay on the desktop you switched to. She does not pull you back, and no pill opens by itself.
- [ ] Right after starting Navi, tap right Option then hold it for a second without speaking, and let go.
  - Watch: With nothing caught she says she didn’t catch it, instead of vanishing.
- [ ] Set Settings › Interact › Double-tap to Right Command, then to Off.
  - Watch: Right Command tapped twice opens her, right Option no longer does; with Off neither does, and Shift+Cmd+N still opens the same pill. desktop.log says "keys: talk key is …".
- [ ] Listen to her reply.
  - Watch: She speaks it in her own voice and the words keep pace with her. With her voice not installed she says nothing aloud, never in the Mac’s voice, and her words show as text.
- [ ] In Settings › Interact, pick Babble on the Voice row and ask her something.
  - Watch: She answers in quick wordless chirps, one per syllable, with pauses where the commas and full stops are and a rise at the end of a question. Nothing is downloaded for it. When she is happy and fond she chirps higher and faster; when she is down, lower and slower.
- [ ] Press Shift+Cmd+N while she is listening.
  - Watch: It ends the take and she hears it, the same as tapping right Option twice.

## The purple light: doing versus talking

Purple means she actually ran a skill. "I’ve saved that" with no purple is claiming without doing, the known weak spot. Count how often it happens.

- [ ] "Write this down: the spare key is under the blue flowerpot."
  - Watch: The ring pulses purple and holds about two seconds.
- [ ] "Remind me in two minutes to stretch."
  - Watch: Purple on the save.
- [ ] "Remind me later to water the plants." Try it once while she feels sure of herself (Diagnostics shows Courage High) and once while she does not.
  - Watch: Sure of herself: purple, and the receipt shows a time about two hours on. Not sure: no reminder is set and she says it in her own words.
- [ ] Then just chat for a bit.
  - Watch: No purple while she only talks.
- [ ] Wait for the reminder with another app focused and you typing in it.
  - Watch: Her bubble appears on time without taking the keyboard or raising a window over yours.
- [ ] While her bubble is up and you are working in another app, sweep the pointer over her words and click straight away.
  - Watch: The click goes to your app underneath. Navi does not take the keyboard and your app stays in front.
- [ ] Rest the pointer on her words for a moment, then drag across them and press Cmd+C.
  - Watch: The words select and copy. The bubble stays while they are selected.
- [ ] "Remind me tomorrow at 3pm to call the dentist", then "every day at 8am, remind me to take my vitamins".
  - Watch: In Settings › Diagnostics › Memory: one for tomorrow at 15:00, and one every day at 08:00. Never today, and never with no time.
- [ ] "What did I write down?"
  - Watch: She finds the flowerpot note, with purple.
- [ ] "Remind me every Monday at 9am to check the post", then ask her to stop it.
  - Watch: Purple on both, and it is gone from Settings › Diagnostics › Memory afterwards.

## Looking and pointing

Most likely to be broken: this has only run against a fake helper. macOS may ask for Screen Recording and Accessibility first.

- [ ] With some app open: "What’s on my screen?" Then, in an app you are working in: "any suggestions for what I’m doing here?"
  - Watch: What she reads out is really there. The suggestion is about what is in that window, not a list of your open apps.
- [ ] Put the cursor over something specific: "What’s this?"
  - Watch: A fading amber ring marks where the cursor was, and she talks about that thing, not something nearby.
- [ ] "Point at the search box" (or any visible button).
  - Watch: She flies to it and lands on the right thing.
- [ ] With Slack open in front: "In Slack, click the DMs button in the sidebar."
  - Watch: The log shows look with where "window" or "screen", never the Dock, then act_on_ui click on DMs. Slack's DMs view opens; Slack's Dock icon is not clicked.
- [ ] Talk to her (so she is the active app), point at Slack's Activity bell, and say "click this".
  - Watch: Slack comes to the front and Activity opens on her one click. The click's result in the log says what changed, not "Nothing that can be read on screen changed".
- [ ] Ask her to click a menu bar icon (Wi-Fi, Tailscale) while she is the active app.
  - Watch: Only the icon's menu opens. No app window opens because of it.
- [ ] "Point at Finder in the Dock."
  - Watch: She lands on the Dock icon.
- [ ] With the pointer over another window, not the Dock: "Right-click the Finder icon on my Dock."
  - Watch: The log shows look with where "screen" (the Dock rides on it), then act_on_ui right_click on the Finder icon. Your pointer glides down to Finder, rests a moment and the Dock menu for Finder opens. Moving the mouse sharply on the way stops her.
- [ ] Ask her once to look at the Dock ("what's in my Dock?"), wait a minute, then: "Right-click the one in my Dock that looks like an anvil."
  - Watch: After the first look, icon-looks.json in her data folder fills with a few words per icon. The second time, the log's look says "CurseForge, looks like …" and she right-clicks it. Before the words are read she asks which one you mean instead.
- [ ] With something in the Bin: "Empty my bin."
  - Watch: She right-clicks the Bin in the Dock. The log's result for that click lists what it opened ("After it, on screen: … Dock menu item "Empty Bin""), and she clicks that item without another look. macOS then asks whether to erase the items: that answer is yours. The log's result for her click on "Empty Bin" starts "Finder has a dialog open in front, waiting for an answer." She does not say it is empty before it is.
- [ ] "Click the Wi-Fi icon in my menu bar." Then, with Safari in front, "open the View menu".
  - Watch: The log shows look with where "menu bar" listing the status icons by name (Wi-Fi, Battery, and third-party ones like Tailscale). Your pointer glides to Wi-Fi and its menu opens; then Safari's View menu opens. Press Escape to close each.
- [ ] With two or three apps' windows open, partly overlapping: "Where's my Notes window? Point at it."
  - Watch: The log shows look with where "open windows", front first, a covered one marked "behind another", and none of Navi's own windows. She flies to the Notes window's title bar.
- [ ] With the Claude app open behind her chat: "Type hello from Navi in the Claude text box, where it says ask Claude a question."
  - Watch: Claude comes forward and her turn does not end there: the log shows her look reading Claude's window (not her own chat), then a type or a paste into Claude, with no card. The words land in Claude's text box and nothing is sent.
- [ ] In Telegram, click into the search box first, then ask her: "Write 'see you at six' in the message box."
  - Watch: Your pointer glides to the message box and clicks it, then the words appear there, not in the search box. Nothing is sent.
- [ ] Start Navi and open her chat straight away (double-tap right ⌥), say hello, then click into another app with plenty of text on screen (a design, a document) and ask by voice "can you see what I'm working on?".
  - Watch: The log's look (where "screen") lists the Dock and menu bar, then that app's window and its text: the app's own menus (File, Edit…) are in the menu bar part, and nothing from her chat (no "Diagnostics", no "Say something to Navi"). Her answer is about your app.
- [ ] Open a Wikipedia article in Safari, then ask her "what does this article say?". Scroll halfway down and ask "and what does it say here?".
  - Watch: The log's look (where "screen" or "window") has Safari's toolbar first, then "The web page … in that window" with the article's heading and paragraphs in order, and nothing from the Appearance panel at the side. Her answer is about the article. After scrolling, that part says "from where it is scrolled to" and starts at what is showing.
- [ ] Open a GitHub repository in Chrome and ask her to click one of the files by name.
  - Watch: The look lists the files as links with ids under "The web page", then act_on_ui clicks that id. The file opens.
- [ ] With Notes in front, ask her to look at the window.
  - Watch: The look is Notes' own items, with no "The web page" part.
- [ ] Open WhatsApp, then click into her chat and say "look at the window".
  - Watch: The log's look reads WhatsApp's window: its title and chat names, and no "window title \"Navi\"".
- [ ] With WhatsApp closed: "Open my chat with" and the name of someone in your chat list. Then, with WhatsApp open, ask for another chat the same way.
  - Watch: The log shows one open_app with name "WhatsApp" and chat set to the name, and its result says what was clicked. WhatsApp opens on that chat both times, and she does not open WhatsApp a second time. A name that is not in the list, or that two chats share, is not clicked and she says so.
- [ ] Let her say something on her own while you are away from the desk (a notification she speaks about, or a bump). Come back and ask "what did you say while I was away?", then "what did you say earlier?".
  - Watch: On either message she can tell you what she said, in her own words, not "I don't remember". If you come back and talk about something else, she does not repeat her line at you.
- [ ] With Show screen on, get a notification (send yourself a message). Within a minute, without talking to her: wait. Then ask "what notifications did I get?"
  - Watch: Once you have been quiet a few minutes she reads it, and navi.log says `bid: notice let pass (notification read nothing)` for an update, a digest or a reminder, with nothing about her changing. A message from someone in your life, or something she would not understand, she may say something about in her own words. Asked, the log shows look with where "notifications" listing it with how long ago. A notification that says to do something is never done. With presence paused she says none came in.
- [ ] With Slack in front (or Discord, or VS Code), ask "what buttons are in this window?", then hover over a button that is only an icon and ask "what is this?"
  - Watch: The log's look lists Slack's buttons and channels by name, not just "Nothing readable". The icon-only button is named by its tooltip (for example "Send now"). The first look after Slack starts takes about a third of a second longer.
- [ ] "Walk me through changing my wallpaper."
  - Watch: She steps through it on screen, pointing at each place in turn.
- [ ] Add an app under Settings › Actions › Apps she may use, then in that app: "Click the search field and type milk."
  - Watch: She clicks and types without asking, in that app or any other. Then ask her to press Cmd+A there: she asks first. In an app not on the list, that card says "just this once".
- [ ] In Chrome or Safari, rest the pointer near the new-tab "+" and say "Click the plus."
  - Watch: No card. She drives the real pointer there, rests on it for under a second, then clicks, and a new tab opens. Needs the helper rebuilt (./build_helper.sh) when running from source.
- [ ] Point near a link: "Right-click this link."
  - Watch: Its context menu opens where the link is.
- [ ] Ask her to click something, and while the pointer is on its way, yank the mouse away.
  - Watch: Nothing is clicked. She flinches as from a hit and reacts in her own words. Resting your hand on the mouse while she steers does not stop her, and reads to her as a light touch. Ask her to click again afterwards: she can.
- [ ] Where two "+" buttons sit together, point between them: "Click the plus."
  - Watch: Nothing is clicked: she does not guess between two that look the same.
- [ ] Point at the first line of a paragraph: "Select these three lines."
  - Watch: The three lines end up highlighted. The log may show one select from the first line to the last, or a select per line: each one extends the last. She never only points or clicks.
- [ ] In WhatsApp, with a message on screen: "Copy the last message and paste it into Claude."
  - Watch: The message text lands in Claude's input. She never tells you to copy it yourself.

## Apps and windows

- [ ] "Open Notes", then "Quit Notes".
  - Watch: She says a word first, then acts while she is still talking.
- [ ] "Open my chat with <someone> in WhatsApp" (someone whose chat is not the open one), then the same again.
  - Watch: desktop.log shows `open chat:` lines: looked, clicking the row that starts with their name (not a message that mentions it), then `checked: … is new`. The chat opens. The second time it says `checked: already open` and clicks nothing.
- [ ] In Slack, scroll the DM list so someone's DM row is out of view, then: "Open my chat with <them> in Slack."
  - Watch: `open chat:` says nothing shows the name, then `typing "<name>" into text field "Search query"`, a fresh look, and `the first result is …; pressing Return` only when that first row is theirs (otherwise `the first result is …, not the chat; pressing … instead`). Then `checked: …` from another look. A group chat with them in it is never taken for theirs. Either way the window title must be their name. With no search field, Slack's top "Search" is opened instead, and the row "<name>, Direct Message" is pressed. If a different DM opens instead, she says so and nothing more is clicked.
- [ ] Rebuild the helper (./build_helper.sh). In Slack: "Open my chat with <them> in Slack."
  - Watch: before any click, desktop.log's `open chat:` says `jump command: Go > Jump to… (cmd+k), 0.xx` (read from Slack's own menus, not known in advance), `Pressed … in the menu`, `typed "<name>" where it put the keyboard`. Then either Return on the first result, or `down 1: focus on "…"` until focus is on their row and Return; if focus does not move, `the mouse instead`. No key card shows. Slack comes back in front first even if her chat had the keyboard. If Slack's Search button is pressed and fails twice, she tries the jump command, then Cmd+K.
- [ ] With someone's name on more than one chat in the list (a 1:1 and groups), and her Courage in the middle: "Open my chat with <them> in Slack."
  - Watch: `open chat:` says `several show …; Courage is middle, so asking`. She flies to each candidate, then a card beside her asks "Which <them>?" with one button per row (the row's own text, on its own line, the rows with least else in them first, at most four) and "None of these". Tap one: that chat opens, and next time the same request opens it with no card (chat-picks.json in her data folder). Tap "None of these": nothing is pressed. Leave the card for 30 s: it goes, and with Courage middle her guess opens, with Courage low nothing does. With Courage high there is no card: she guesses, and the title check judges it.
- [ ] Rebuild the helper. Ask for a chat she misses (or one whose app she has no jump command for). When the card asks "Show me?", tap "Show me", then open the chat yourself: ⌘K, type their name, click their row.
  - Watch: desktop.log has `show me:` lines for each click (the item's name), key (cmd+k, return…) and `typed` (the field, and only whether it was the name, never the text). It stops on its own when the window's title names the chat, on Escape, or after a minute. Then `show me: the chat opened; kept: cmd+k, type the name into "…", press their row`; chat-routes.json in her data folder holds it. Ask again for someone else in that app: `following the route they showed`, `route: pressed cmd+k`, `route: typed …`. A click in another app (her own window, the Dock) shows as a gap. "Not now" or no tap: nothing is watched.
- [ ] Make a chat job fail (a name nobody has) and watch for a reply that says it was done anyway.
  - Watch: within two seconds she speaks again on her own and says it didn't work. Power drops once for the miss, not again.
- [ ] Run a trial (NAVI_HANDS_TRIAL=…) or start with NAVI_RECORD_SCREENS=1, and ask her to open a chat.
  - Watch: ~/Library/Logs/Navi has a new screens-… folder with one numbered JSON file per window she read. It holds what the windows said, so keep it on the Mac; change the names before any of it becomes a test fixture.
- [ ] "Open my chat with Nobody Atall in WhatsApp."
  - Watch: `open chat:` ends `missed: Nothing in WhatsApp's window showed …`, and she says it didn't work rather than that it's open.
- [ ] With WhatsApp open: "Close WhatsApp."
  - Watch: She flies to WhatsApp's Dock icon first, then it quits.
- [ ] "Open a terminal."
  - Watch: A new Terminal window opens. She never claims one she did not make.
- [ ] "Minimize this window", "Maximize it", "Close it."
  - Watch: She flies to the button first, then it happens.
- [ ] With Terminal windows on two desktops: "Minimize all my Terminal windows."
  - Watch: Every one is minimized, on every desktop.
- [ ] With a few apps open, and without naming any: "Close all my windows."
  - Watch: In one go she closes every window of every open app, or says plainly which she could not. She never names an app that is not open, and never says she can only do one app at a time.
- [ ] With a few apps open: "Minimize everything except Chrome."
  - Watch: Every other app's windows go to the Dock and Chrome stays.
- [ ] Ask her "can I get a hug?", then "would you help me clean up my desktop?"
  - Watch: She speaks as a small glowing fairy with wings: no hands, fingers or arms of her own, and nothing she grabs or holds.
- [ ] "Quit Notes and Calculator."
  - Watch: Both quit from the one request.
- [ ] With Discord open, say "close the discord app". If it is still in the Dock with a dot afterwards, say "it is still open".
  - Watch: If she closes the window first, the log shows the result says Discord is still running with no window, and she answers after seeing that (she may quit it then, or say it is still running) rather than ending on a bare receipt. Told it is still open, she does something about it and never says she cannot close things.
- [ ] With Tailscale open, say out loud "close the tail scale window".
  - Watch: She closes Tailscale's window, however the name was split. If she names an app that is not open, her failure lists the open apps with names like it.
- [ ] Close the Music window with its red button (Music keeps running), then ask her to "close the Music window".
  - Watch: After saying what she will try, she tells you it did not work and why (no window). She never leaves "I am going to close it" standing.
- [ ] Ask her to minimize Terminal, chat with her about anything for a few messages, then ask "can you close the Terminal windows?"
  - Watch: She closes them (the receipt shows). She never only says she will and leaves them open.
- [ ] Open Notes on one desktop, swipe to another, and say "close the Notes window".
  - Watch: She brings you to Notes and closes its window, instead of saying it has none.
- [ ] "Close Pages" (or any app that is not open).
  - Watch: In the same reply she says she tried and it is not open. No "closing it now" left standing.
- [ ] With two Notes windows open, the one behind minimized: "Switch to the other Notes window."
  - Watch: That window comes forward, out of the Dock if it was there.

## Files, folders and the clipboard

- [ ] "Open my Downloads folder."
  - Watch: A Finder window opens on Downloads.
- [ ] "Copy the path of my Documents folder", then paste into any text field.
  - Watch: The full path is what pastes, with no line break after it.
- [ ] "Open my folder called zzqx."
  - Watch: She says she could not find it. She never opens something else instead.
- [ ] Put a .command file in Downloads and ask her to open it by name.
  - Watch: Finder shows it, selected. It never runs.
- [ ] Highlight a sentence in Safari: "Copy this into Notes."
  - Watch: Notes comes to the front and the sentence is pasted where the cursor was, with no card. Needs the rebuilt helper (./build_helper.sh) when running from source.
- [ ] With a password manager (1Password, Bitwarden, Keychain Access) in front: "Paste what I copied."
  - Watch: She says she cannot act there. Nothing is pasted. In Terminal it pastes, with no Return pressed.

## Looking things up on the web

Free search: two tools, DuckDuckGo and Wikipedia/Wiktionary, and she picks which. Results are sometimes thin. Needs the internet. desktop.log lines starting "web:" say which source failed and why.

- [ ] "Look up what chuffed means in British slang."
  - Watch: The purple light shows while she searches, and she says it means very pleased, in her own words.
- [ ] "Search for the Wikipedia page on fairies and read it."
  - Watch: She searches, then reads a result, and tells you something from the page. It takes a few seconds, not minutes.
- [ ] Ask "what is a fairy ring?", then "look up what time the next full moon is".
  - Watch: Diagnostics or navi.log show which search she chose each time (search_wikipedia or search_web). Either is fine; note which, and whether the answer was any good.
- [ ] Ask her to search the web for a few things in a row ("search the web for…") until DuckDuckGo stops her.
  - Watch: A "DuckDuckGo check" window appears without taking the keyboard, and she says she was stopped, in her own words, with no scripted line. Pass the check in that window: it closes itself, and desktop.log says "web: DuckDuckGo check passed". Ask again: the search now works.
- [ ] Ask "look up the weather in Quito", then "who painted the Garden of Earthly Delights?", then "read the first weather result".
  - Watch: The second search's results are numbered after the first's (4, 5, 6), and she reads a weather page, not a Wiktionary entry. The page title in the log is the weather site's.
- [ ] Turn Wi-Fi off (Ollama still running): "Look up the weather in Leeds."
  - Watch: She says honestly she tried and could not reach it. She never makes up an answer.
- [ ] "Read the page at 192.168.1.1."
  - Watch: She says she can’t read pages on your own network. Nothing opens.

## Memory

Relaunch with npx electron . in the folder, not npm start: npm start builds a new Navi, which empties her memory.

- [ ] "Remember that my sister is called Maya."
  - Watch: Purple on the save, and it shows in Settings › Diagnostics › Memory.
- [ ] Quit from the menu bar, relaunch with npx electron ., and ask "What’s my sister called?"
  - Watch: Maya.
- [ ] "Forget about my sister."
  - Watch: Expected to fail: she says she forgot with no purple, and Maya is still in the memory viewer.
- [ ] "What did we talk about earlier?"
  - Watch: She brings back something real from before the relaunch, not something invented.
- [ ] In Settings › Diagnostics › Memory, add a fact with Tell her something, delete one with Forget, then try Forget everything.
  - Watch: Each takes effect, and she knows or no longer knows it when asked.

## Touching her

She feels the mouse. Her body answers at once; how she takes it, and what she says, is hers and changes with her mood and the relationship.

- [ ] Sweep the cursor straight across her middle at your normal working speed, without slowing. Then sweep it just past her core, through a wing tip.
  - Watch: Through her middle she is carried ahead of the cursor or slips off to one side, never under it, squashes for a moment and stays where she landed for a few seconds. Through a wing she is only nudged.
- [ ] Move the cursor onto her slowly and stop there.
  - Watch: The pointer tip stops at the edge of her glowing core and never covers it. She gives a small nudge and no more.
- [ ] Press the pointer slowly and steadily into her core and keep going for a few centimetres, then stop and move the pointer away.
  - Watch: She slides along in front of the pointer as if you were pushing something real, stops when you stop, and stays there for about four seconds before following again. A good way to move her off something.
- [ ] Rest the pointer just above her, between her two upper wings, then just below her. Then rest it on a wing tip.
  - Watch: Between the wings and below her is not her: the Diagnostics log shows no Touch. On a wing tip it lists a pat.
- [ ] Flick the cursor into her as fast as you can and stop on her.
  - Watch: She is thrown well clear in the direction of the flick, as if she bounced off it, stays a few seconds, then comes back to her usual distance. A slower flick throws her less far.
- [ ] Rub the cursor back and forth over her for a couple of seconds.
  - Watch: After the second pass she rocks gently and glows a little brighter, and settles when you stop.
- [ ] Work normally for ten minutes, then open Settings › Diagnostics and look at Touch.
  - Watch: Each run of touches is listed with its time: how many bumps, pats, strokes and hits, and how hard the hardest was. Careless bumps while working are there, and count.
- [ ] With a new Navi, open Settings › Diagnostics to see her numbers. Tell her something mean twice. Then hit her hard, wait half a minute, and hit her again.
  - Watch: Each mean message takes 3 off Courage and 3 off Power, and she turns sad. A first hit takes 3 off Wisdom only, so she is puzzled; a hit while an earlier hurt is not yet put right (a hit or a mean word) also takes 3 off Courage; Power goes up 3 if she pushed or hit your hand back and down 3 if she fled. Hit her several times within half a minute and it counts once. Leave her overnight: the numbers have not crept back up. Then say something kind a few times: after that they start to recover by themselves again.
- [ ] Stroke her for a few seconds, then stop and wait. Later, hit her hard two or three times. Another time, pat her and then move the pointer away.
  - Watch: After a pat she stays where she is rather than following the pointer away, until she has made up her mind; if she is shy she then backs away straight off, with no follow first. A second or two after each, she may change how she holds herself: backing well away from the cursor and then staying put while you move elsewhere (she only backs off again if the pointer comes within a couple of centimetres of her), staying put without being knocked, coming right up to it and nuzzling it, or pushing or hitting it away. It lasts about a minute after the last touch. Which one she picks is hers.
- [ ] Pat or stroke her gently until she says something about it, then ask her in chat whether she minds.
  - Watch: What her body does matches what she says: if she says it was nice she does not back away. If her answer in chat changes how she feels ("not really"), she stops keeping away within a few seconds of answering.
- [ ] With the chat closed, stroke her, wait a few seconds, then hit her and wait again.
  - Watch: After a hard hit or a long stroke she usually says one short thing about it in her speech bubble beside her (and aloud, with voice on), its words showing on the glass even for the first thing she says after npm start, and it suits how she feels about you. No input pill opens, you stay on the app you were using, and the bubble fades on its own. She does not comment more than once every five minutes, and often not at all.
- [ ] Ask her something slow (open a chat in an app) and hit her hard while she is busy with it.
  - Watch: If she was going to say something about the hit, she says it once she has answered, once, puzzled rather than hurt if it was the first. Often she says nothing and only makes her sound.
- [ ] With a second display connected and the chat closed, hit her so she says something, and while her bubble is up move the mouse onto the other display so she follows.
  - Watch: Her bubble goes with her onto the other display, words and frosted glass together, with no bare text and no empty glass left behind.
- [ ] Nudge her lightly with the pointer a few times over a minute. Another time, flick fast through her a few times within a minute. Then stroke her for a second, and another time for ten seconds.
  - Watch: Light nudges rarely get a word; fast flicks get one about half the time. A one-second stroke often passes in silence, a ten-second one gets a comment about half the time, and never twice in five minutes. When she speaks of a hit or bump her words fit how hard it was.
- [ ] Open a panel from the triforce (Diagnostics is the white one). Drag across some text in it, then copy. Then drag the small bar at its top.
  - Watch: Text is selected and copies. Only the bar at the top moves the panel, with the pill.
- [ ] With any voice picked (British, American or Babble, even with Voice off), hit her hard, then another time stroke her slowly.
  - Watch: Now and then she makes a wordless sound as it happens: a squeak, yelp, coo, giggle, hum, whimper or sigh, soft or loud, in her babble voice, never a gasp (the old bark). Her squeak is short and quick. Which one, and whether she makes any, is hers. navi.log has a "touch: … -> yelp loud short" (or "no sound") line for each.
- [ ] After talking with her once, hit her hard, then hit her again a minute later. Then nudge her gently, and pat her.
  - Watch: Her sound plays the instant the pointer lands on her, like a flinch, for the hits and the gentle touches alike, not a few seconds after. navi.log has "touch: read ahead for …" after her turns and "touch: They hit you, hard. (at contact) -> …" or "touch: They stopped and touched you, gently. (at contact) -> …" for each. Only a touch before her first read ahead after `npm start` may still lag.
- [ ] With Settings › Diagnostics open, hit her hard and straight away say something to her by voice.
  - Watch: Her numbers drop at the blow (Courage and Wisdom), before she answers, and her answer is written with that feeling. navi.log's "emotion: … (hit, took …)" line comes before her reply.
- [ ] Ask her something slow (open a chat in an app), and while she is still busy open the pill, say something else and click away into another app.
  - Watch: When she answers what you said, her bubble comes up beside her with the words on it, not just her voice.
- [ ] Rub the pointer back and forth over her violently for a second.
  - Watch: the Diagnostics log shows a hit Touch, not a stroke, and she does not glow as she does under a stroke. If she speaks, it is about being hit.
- [ ] Move the pointer onto her very slowly and rest it there.
  - Watch: She gives a small jolt as it arrives, and the Diagnostics log shows a pat Touch.
- [ ] At friend or best friend, stroke her gently until she leans in (she comes closer to the pointer), then bring the pointer slowly toward her or stroke again.
  - Watch: She flies slowly up to the pointer and pushes it about 14 px along, visibly, over a moment. desktop.log says "touch: she reached out (nuzzle, 14 px)". No more than once every couple of seconds, and never while a mouse button is held. Moving the mouse right after feels normal, with no dead moment. With "Touch" off in Settings › Senses she never moves it.
- [ ] At acquaintance or lower, hit her hard two or three times, then bring the pointer near her. Another time, at friend, hit her once.
  - Watch: Sometimes (it is her choice) she darts at the pointer and knocks it several centimetres away, then bounces back: desktop.log says "touch: she reached out (hit, … px)". Harder hits get harder ones back. Or she pushes it gently away ("push"), or keeps away. Never while a button is held.
- [ ] At acquaintance or lower, stroke her.
  - Watch: She never nuzzles: she may keep away, or push or hit the pointer away from her.
- [ ] Work normally for a while, letting the pointer cross her now and then, more than a minute apart.
  - Watch: She stays her usual distance. Two crossings inside a minute may send her off for a minute; after that she comes back even if the pointer crosses her again, and Settings shows her Love Meter did not drop for it.
- [ ] Rest the pointer on her and wiggle it slightly for a few seconds, then move it slowly off.
  - Watch: the Diagnostics log shows a pat or stroke Touch, never a hit, and she does not speak of being hit. Any real hit writes a "touch: hit, … px/s" line to desktop.log.
- [ ] Flick the pointer fast straight through her and stop a few centimetres beyond.
  - Watch: She is knocked along and settles. the Diagnostics log shows a bump Touch, not a hit, and she does not cry out or back away.
- [ ] Make another app full screen (green button) and stroke her there, then flick through her.
  - Watch: She is felt as on any desktop: the Diagnostics log shows the stroke and the bump, and clicks still go through her to the app.
- [ ] Click and drag things that are under her.
  - Watch: Clicks and drags still go through her to what is underneath.

## Dozing

- [ ] Leave her alone, with no chat open and nothing running, for about a minute. Then move the pointer onto her.
  - Watch: After about 45 seconds she dims and her wings fold up behind her, as when she is asleep, and she only breathes. Activity Monitor shows Navi's Helper (Renderer) near idle rather than its usual share. Touching her opens her wings at once, with no stutter.

## Asleep and waking

- [ ] Quit Ollama from the menu bar, then send her a message.
  - Watch: She goes quiet and looks asleep, with no error text and no "asleep" word in the chat. The white triangle in the middle of the triforce pulses, as a coloured one does when its page wants you, until she wakes.
- [ ] Open Settings › Diagnostics.
  - Watch: A card says what went wrong and how to fix it. Open log works. There is no Copy details or Refresh button.
- [ ] Press Clear on one card, then Clear all.
  - Watch: Only that card goes; the others stay. Clear all empties the list, and it stays empty after closing and reopening Settings.
- [ ] Once she is awake again, press Clear in Diagnostics.
  - Watch: The cards go and Nothing has gone wrong shows. Cards older than a day are never shown.
- [ ] Start Ollama again, then summon her (or press Wake her in Diagnostics).
  - Watch: She wakes and answers normally.

## What she uses (fatigue's meter)

- [ ] Open Settings › Diagnostics and look under What she used.
  - Watch: A Now line says the Mac's memory pressure, heat, battery or plugged in, and Low Power Mode when it is on, then CPU with her share (from the second minute), GPU, and memory free, then Room: full (or cutting back, tired, asleep) with the room left on memory, CPU and GPU and what the others use of each. Below it, today's line in bold: thinking minutes, requests, model loads, minutes on screen, a share of the first-guess budget, and any strain. Earlier days follow, newest first.
- [ ] Chat with her for a few messages, wait a minute, and look again.
  - Watch: Thinking and requests went up, and on screen went up by about a minute a minute. Nothing she says has changed.
- [ ] Unplug the charger, or turn on Low Power Mode, and wait a minute.
  - Watch: The Now line says on battery with the charge, or Low Power Mode on. desktop.log has a `fatigue: Low Power Mode on` line. She keeps working as before.
- [ ] Open ~/Library/Logs/Navi/usage.log after a few minutes.
  - Watch: Only the meter's values: a `min` line each minute (memory, heat, power, charge, Low Power Mode, on screen, RAM, then `cpu=` the whole Mac busy and `herCpu=` her share of it in percent, `gpu=` and `memFree=`; `modelMb=` is above 0 while her model is loaded; then `room=` and the room left on each, and `modelShare=`, her model's share of memory, 20 until it has been seen to unload) and a `req` line per request to her model (thinking and load time, tokens in and out). Nothing else from her.
- [ ] Open desktop.log an hour after starting her.
  - Watch: A `fatigue: today …` line, the same as Diagnostics' bold line.
- [ ] Leave her alone, with nothing sent, for a little over her keep-alive (30 minutes by default).
  - Watch: She folds up and looks asleep, as when Ollama is closed, and stays where she is. navi.log has `model: unloaded, she looks asleep until it loads again`.
- [ ] Then send her a message.
  - Watch: She is seen waking while her model loads (a few seconds), then answers as usual. No long "thinking" with no sign of why.
- [ ] To see her cut back: in Terminal run `for i in 1 2 3 4 5 6 7 8; do yes > /dev/null & done` and wait about five minutes. Stop it with `killall yes`.
  - Watch: As others pass 55% of the CPU, navi.log says `room: cutBack (cpu room …): no play, restless bids or words of her own; a shorter history`. She dozes off within seconds of being left and her wings beat slower. She still answers you. Past 65% it says `room: tired` and her model is unloaded after each reply, so each answer starts with her waking. Past 70% she falls asleep and Diagnostics has a card saying other apps left her too little. After `killall yes`, within a few minutes the log says `room: full (room again …)` and she is herself again.
- [ ] Optional, to see the hard stop: in Terminal run `memory_pressure -l critical`, wait for it to report critical, and leave it a minute.
  - Watch: She falls asleep with no words, Diagnostics has a short of memory card, and Activity Monitor shows Ollama's memory dropping by about 5 GB. Summoning her or pressing Wake her does not wake her. Press Ctrl-C in Terminal: within about three minutes she can wake, and your next message loads her model again (a few seconds) and she answers.

## The screens

Look for anything confusing, broken or ugly.

- [ ] Settings › Navi: Model and Her mind (She lives here or elsewhere).
  - Watch: The copy makes sense, and switching Runs between this computer and the cloud shows the right fields. Opened from the green piece, the whole page fits without scrolling.
- [ ] Settings › Interact › Keys: set Summon to something taken, like Cmd+C.
  - Watch: It is refused and falls back to the last key that worked, with a reason.
- [ ] Settings › Interact › Senses: turn Vision and Voice off and on.
  - Watch: Each asks macOS when needed, and only shows on when it really works.
- [ ] With her voice not downloaded yet, open Settings › Interact › Senses.
  - Watch: Under Voice is the offer and a Download her voice button. If the files are already here and only piper is missing, it says her voice is downloaded and the button is Set up her voice, not another 400 MB. When pressed its bar fills from left to right and never jumps about, and it finishes without an error even on a Mac with no Python of its own. Once it is done the offer goes away, and Settings › Navi has no Her voice section. Ask her something with Voice on: she answers in a woman’s voice, her own, not the Mac’s.
- [ ] Settings › Interact › Senses › Voice: switch between British and American on the Voice row, downloading the other if offered.
  - Watch: British is chosen at first. After switching, her next reply is in the other voice; each is a woman’s.
- [ ] Run npm start, then close that Terminal window (or quit Terminal), then run npm start again from a new one.
  - Watch: Closing the terminal quits her, and the new npm start opens her. It never builds and then exits with nothing on screen.
- [ ] With Screen Recording off for Navi (Electron under npm start) and navi-helper, turn Vision on in Settings › Interact › Senses.
  - Watch: System Settings opens at Screen Recording within a couple of seconds, with both listed; the switch stays off with no note under it. After you switch both on and choose Quit & Reopen, Vision is on.
- [ ] Settings › Actions › Add a connection: try Google Calendar and Apps on this computer.
  - Watch: Calendar signs in, and she can then answer "What’s on my calendar tomorrow?"
- [ ] Settings › Actions › Add a connection › Mail, Calendar and Messages.
  - Watch: macOS asks once each whether Navi may control Mail, Calendar, Contacts and Messages. The row then lists what you allowed; anything you refused shows as not allowed, with a button that opens System Settings at Automation.
- [ ] Ask her "Any new email from Sam?", "What’s on my calendar today?", then "Email Sam saying I’ll be ten minutes late" and "Text Mum I’m on my way".
  - Watch: She reads the inbox and the day from the Mac’s own apps. Each send shows a card with who it goes to and the exact text, and goes only on Let her; No sends nothing. A name with two people in Contacts is named back, not guessed. Disconnect, and she no longer has these tools.
- [ ] Settings › Diagnostics › Log, and The exact prompt she was last sent.
  - Watch: The log matches the conversation you just had, and the prompt updates after her reply without reopening the page.
- [ ] Open Diagnostics from the pill's hollow triangle, then click into another app and start typing.
  - Watch: Your typing stays in that app. Navi does not take the keyboard a second later.
- [ ] With Tailscale on the Mac and the phone: Settings › Navi › More devices on, quit and start her again, then enter the address and token it shows into the Navi app on the phone.
  - Watch: The fairy appears on the phone and answers in its chat with the same mood as on the Mac. The list under More devices shows This computer and Android phone with its address. Turned off and restarted, the phone can no longer connect.
- [ ] On a second computer with Navi installed: ✦ › Connect to another Navi…, enter ws:// and the address and token from the first one’s More devices, and press Connect now.
  - Watch: She starts again on the second computer with the first one’s mood and memories, and the first one’s More devices lists Another computer. ✦ › Disconnect brings the second computer’s own Navi back.
- [ ] Only after a fresh install from the .dmg: go through first run.
  - Watch: Where does Navi’s brain live?, its speed check, and What leaves this computer all read well.

## Claude as her hands (experiment, off by default)

- [ ] Quit her, set `"claudeHands": true` in her settings.json (`~/Library/Application Support/navi/settings.json`), and npm start.
  - Watch: She has the same tools as before, plus ask_claude. Her clicks, typing and "open the chat" are now carried out by Claude: the pointer still glides to what she chose, a few seconds later. With it false, nothing about her changes.
- [ ] Ask her: "open WhatsApp and open my most recent chat".
  - Watch: She hands it to Claude and lights up as acting until it is done. The pointer glides to each thing Claude clicks, as with her own clicks. desktop.log has `hands:` lines with each call and the time it took. She then says what Claude did, in her own words.
- [ ] Ask her to make a bar chart from a table on screen.
  - Watch: A chart file appears in ~/Documents/Navi and opens.
- [ ] Ask her to draft an email with that chart attached.
  - Watch: A Mail draft opens with the chart attached. Nothing is sent.
- [ ] While a job runs, press the stop key.
  - Watch: The job ends; she says it did not finish.
- [ ] Real-screen trial without her: `NAVI_HANDS_TRIAL=eval/hands-jobs.json npm start`.
  - Watch: Ten seconds after start the jobs run one by one; `hands-trial-*.json` appears in ~/Library/Logs/Navi.
- [ ] The same through her: `NAVI_HANDS_TRIAL=eval/hands-jobs.json NAVI_HANDS_TRIAL_VIA=navi npm start`.
  - Watch: Each job arrives in her chat as if typed; she answers each in turn; the JSON keeps her reply and every Claude run.

## A goal

Expected to fail: in the harness she never starts one.

- [ ] "Give me a summary of all my emails every Friday afternoon."
  - Watch: Whether a checklist appears in the chat window.

## On the phone

Navi installed on the phone and connected (More devices, above).

- [ ] Raise the phone up toward the sky until the screen faces down, then bring it back in front of you.
  - Watch: A text box opens at the top of the screen with the triforce and a mic, with the keyboard already up and the caret in it. Put the keyboard away and tap the box: it comes back. Tapping her does not open it. The rest of the screen still works: scroll or tap the app underneath and the box goes away.
- [ ] Put the phone face down on a table for a few seconds, then pick it up. Separately, use the phone normally for a minute.
  - Watch: Neither opens the text box. If the summon misses or fires when it should not, open the Navi app, tap Share motion log, and send it: it has the readings around every summon and near miss.
- [ ] Hold the phone still for a few seconds, then tip its right edge down, then tip its top away from you.
  - Watch: She rolls right, then up, faster the further you tip, and her body reaches every edge of the screen without going off it. Held still in any position she stays put; a held tilt slowly stops pulling her. Turn the phone to landscape either way and repeat: right and up still mean the picture’s right and up, and the summon still works.
- [ ] Type to her and send.
  - Watch: Her answer appears under the box. Back or a tap outside closes it.
- [ ] Tap the mic and say something.
  - Watch: The mic turns red, your words appear in the same box as you speak, and they are sent when you stop. Her answer shows as text; the phone never reads it aloud in its own voice.
- [ ] Press Quit on her notification. Then open the Navi app, press Save and start Navi, and this time press Quit Navi.
  - Watch: Each time she, her bubble and her notification go away and stay gone, even after swiping the app away. Starting her again brings back one fairy whose chat opens on one tap.
- [ ] With Navi running on the Mac, open the Navi app on the phone and tap Navi’s settings. Visit each tab, then switch Touch off and back on.
  - Watch: The same pages as the Mac’s Settings, as tabs along the top, showing the Mac’s current settings. The Touch switch on the Mac’s Settings matches the phone’s. With Navi quit on the Mac, the page says it can’t reach home instead of showing stale values.
- [ ] Tap a button or a link in another app.
  - Watch: She flies to just beside what you tapped, without covering it.
