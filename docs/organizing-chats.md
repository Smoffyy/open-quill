# Organizing your chats

## The sidebar list

Chats appear under **Recents**, newest first. Star a chat from its menu to move it into **Starred** at the top. **Group by** on Recents groups the list by project, by tag, or not at all.

Each chat's menu (the **⋮** on hover, or the arrow beside the title in the top bar) has **Star chat**, **Share**, **Add to project**, **Add to folder**, **Tags**, **Export as**, **Archive chat** and **Delete chat**. A chat that is still writing can be stopped from the same menu. To rename the open chat, click its title in the top bar.

## All chats

**Chats** in the sidebar opens the full list at `/chats`, with **Active** and **Archived** tabs. Press **Select** to pick several chats, or **Select all**, then **Archive**, **Unarchive** or **Delete** them together. Archived chats leave the sidebar but are kept until you delete them. In Code the same place in the sidebar reads **Sessions** and lists your Code sessions at `/sessions`.

## Search

`Ctrl+Shift+F`, or the search button at the top of the sidebar, searches the titles and text of all your chats. Type at least two characters. Matches are highlighted, and the arrow keys move between them.

## Projects

A project is a topic you keep coming back to, such as a trip, a course, a client or a piece of writing. Every chat in it shares the same context. Open **Projects** in the sidebar to see, search, sort or create them.

Inside a project you get:

- **Instructions** that apply to every chat in the project.
- **Knowledge**: documents for the assistant to work from. Upload files or folders, drag them in, or create and edit text files in place. Every chat in the project can search and read them, PDFs and Office documents included, and says which document it used. Only you change them. A bar shows how much of the storage is used, and **Download all** saves everything as a zip.
- **Notes**: a shared document every chat in the project reads. The assistant adds decisions, facts and open questions here as you work, so a new chat knows what earlier ones settled, and you can edit the notes yourself.
- **Earlier chats**: the assistant can search the project's other chats and read one when you refer back to it.
- A composer for starting a new chat in the project, and the list of chats already in it.

Move a chat in or out with **Add to project** in its menu or in the composer's **+** menu. Deleting a project deletes its knowledge and notes but keeps its chats.

## Folders

Folders are the light way to tidy the sidebar. Unlike a project, a folder shares no instructions or knowledge: it only groups chats. A chat can be in a folder and in a project at the same time. Code sessions are not filed in folders.

- Click the **+** on the **Folders** heading to create one, then type its name. Rename or delete it from its **...** menu. The number beside the name is how many chats it holds.
- Drag a chat onto a folder to file it, or choose **Add to folder** in the chat's menu. Drag it back onto **Recents** to take it out. Filed chats are listed inside their folder instead of under Recents.
- Drag a folder to change the order, or use **Move up** and **Move down** in its menu.
- Pressing **New** while a chat from a folder is open starts the next chat in that folder. The folder's name appears above the composer, and its **x** starts the chat outside the folder instead. The **+** on a folder row starts a chat there directly.

Deleting a folder keeps its chats and returns them to Recents.

## Artifacts

**Artifacts** in the sidebar lists the documents your chats have written. Filter by file type, and click one to open it in its chat. A project's knowledge stays on the project page and a Code session's files stay in the session. See [Artifacts and Code sessions](artifacts-sandbox.md).

## Scheduled tasks

The clock button beside **New** in the sidebar, or **Scheduled tasks** in the command palette, lists tasks that run a prompt for you on a schedule. Each task runs on its own schedule, such as every day at 9:00 AM, weekdays at 8:00 AM or every Friday. **New task** opens a blank task. The cards at the bottom of the page, such as **Morning plan**, **Language practice** or **Weekly review**, open the same editor already filled in, so you can change anything before saving. Click a task in the list to edit it again.

- **Name** and **Instructions**: the instructions are sent as your message on every run, so write them the way you would ask in a chat.
- **Repeat**: every day, weekdays, on chosen days (any mix of days of the week), every few minutes, hours or days (5 minutes to 7 days, counted from the last run), or once at a date and time. Daily and weekly tasks run at the time you pick.
- **Model**: the workspace default, or any model you can use.
- **Search the web**: shown when web search is set up on this server and the model allows it. Off, a run only uses what is on this server.
- **Keep runs in one chat**: every run continues the same chat, so the assistant can see what it said last time, which suits a running journal or a lesson series that should not repeat. Off, every run starts a new chat.
- **Active**: a paused task keeps its settings and only runs when you choose **Run now**.

Each run's reply lands in a chat you can answer like any other. Each task in the list shows its schedule, its next and last run and, when a scheduled run could not start (no model available, the budget reached, the previous run still going), the reason. It also has buttons to open the latest result, **Run now**, pause or resume it, and delete it. Sort the list by next run or by creation date.

A task runs on the server, so it only fires while the server is running, at the server's local time; a run missed while it was off happens once when it starts again. Beyond web search, a run works from the model's own knowledge plus your memory, instructions and any tools or connectors you have set up. That suits routines such as a plan for the day, a short lesson, practice drills, meal plans, a weekly review or journaling prompts. A task that starts a new chat each time does not see earlier runs, so instructions that should vary from day to day can ask the model to use today's date.

## Export and import

These are under **Settings → General → Your data**, except for exporting a single chat.

- **Export** downloads one ZIP file with your chats, every branch, their attachments, tags, folders and projects, plus your styles and memory. Artifacts, project files and the files of Code sessions are not part of it: download those from the chat, the project or the session.
- **Import** reads that file back, and also the JSON files of older versions. Chats keep their dates, a chat that is already here is skipped, and nothing you have is overwritten.
- **Export as** in a chat's menu saves a single chat as Markdown, JSON or PDF. Markdown and PDF hold the text of the conversation without the assistant's tool steps. The PDF has the title and export date, a summary if the chat has one, and each message labelled by who wrote it.

### From ChatGPT or Claude

1. Ask for your data. In ChatGPT: **Settings → Data controls → Export data**. In Claude: **Settings → Privacy → Export data**. Both send you a link by email.
2. In Open Quill, choose **Import from ChatGPT or Claude** and pick the ZIP as you received it. If you got several, pick them all at once.

The file is read in your browser and goes only to your own server. What comes over:

- Every chat with its title, dates and branches, tagged **ChatGPT** or **Claude**. Starred and archived chats stay that way when the export says so.
- The assistant's thinking, the code it ran, and Claude artifacts and ChatGPT canvas documents, as code blocks in the reply.
- Pictures and files that are in the ZIP. The server's upload limit applies. Claude's export has the text of documents but no pictures. A file that is missing or refused is named in the message instead.

Projects, custom GPTs, memory and web search results are not imported. You can import a newer export later: chats that are already here are skipped, even if they went on in the meantime.