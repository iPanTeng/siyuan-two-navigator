## Pick a folder on the left, browse its notes on the right

Expand as many notes as you like. The folders on the left stay in place.

![Selecting Travel Plans shows the packing list and other notes on the right](guides/trip.png)

Switch from Travel Plans to Reading Log without losing your place in the folder list.

![Reading Log shows book notes on the right while the folders stay in place](guides/books.png)

Scroll and resize the panes independently, or switch to a single pane. Search by title and pin frequently used notes. The examples use custom colors. By default, Navigator follows SiYuan’s document tree colors.

### SiYuan’s native context menu

Right-click on the left to create a subfolder. On the right, right-click a note to create a child note or right-click empty space to add a note to the current folder. Start typing the title right away.

![Creating a document from the context menu in an earlier version](guides/context.png)

The screenshot shows an older menu. You can now choose **Show in folders** (显示在目录栏) or **Show in notes** (显示在笔记栏).

### Which documents appear on the left?

The first two levels appear on the left by default. Deeper levels appear on the right. Move a folder to the right and all its descendants follow. Move just the folder back to the left and its children stay on the right. Your notes stay in place in SiYuan.

To organize all notebooks at once, click the gear at the bottom left and choose **Organize by depth** (自动整理目录层级). When you confirm, Navigator applies your chosen depth once. **This includes closed notebooks and replaces your manual layout.**

Requires SiYuan 3.9.0 or later on desktop or in a desktop browser. Click **N** in the sidebar to open Navigator. The interface is in Simplified Chinese.

### Dragging, opening and pinning

Navigator shares SiYuan’s setting for automatically locating the current document. Turn it off to keep your place when switching tabs. Manual location remains available.

- Drop one or more documents at the caret in an editable document to insert references. Drop them on the tab bar to open them or on a supported database row or card to add linked entries. The originals stay in place.
- Drag within Navigator to move or reorder documents. Drop on the center of a notebook row to move to its root. With custom sorting enabled, drag notebook rows to reorder them.
- Drag a tab onto the navigator to move or reorder its document. A folder in the left pane must remain directly under a notebook or another folder. Drag a heading or list item from the editor to turn the first dragged block and its contents into a document.
- **Conversion changes the original structure.** Hold Option (Alt) while dragging a document into the editor and release at a highlighted block boundary to turn it into a heading. For a reference, drag without Option. Undo in the editor may not restore a standalone document. If a batch stops midway, earlier conversions remain in place. If the operation times out or the editor still shows old content, refresh Navigator and reopen the destination tab. Check both locations before trying again.
- Drag notes into the pinned area to pin or reorder them. Folders in the left pane cannot be pinned this way. If the area is empty, a drop target appears over the note list header during the drag. The button next to the pinned heading toggles whether the area stays in view while scrolling.
- When you open the same SiYuan workspace in two windows on one device, pinning, unpinning or reordering notes in one window updates Navigator in the other without clearing your selection.
- Option-click to split right or Command-Shift-click to split below. When reusing the current tab, middle-click or Command-Option-click to keep that tab open. Use Alt and Ctrl on other platforms.
- Click an icon to change it or expand child documents according to SiYuan’s settings. When notebook root documents are enabled, normal dual-pane browsing follows the parent title setting. The arrow still expands the tree.
- Reopen closed notebooks below the tree. The folder pane’s More menu uses SiYuan’s controls for encrypted notebooks, ZIP import, index rebuilding and global sorting when available.
- When publishing is enabled and you can edit, choose Publish Access Control from the folder pane’s More menu. Select the notebook or document in SiYuan’s native tree. Opening this mode leaves permissions unchanged. SiYuan handles access settings and passwords.

### Upgrade notes

Keep `placements.json`. Older versions won’t show layout changes made in this version.

Upgrading from a version earlier than 0.1.32? Take screenshots of your settings, colors, and shortcuts first. You’ll need to set them up again.

SiYuan can sync plugin data. Your browsing position stays on this device.

### License

Individuals and companies may use this plugin at work for free. Modification and free redistribution are permitted with the original copyright notice intact. Selling the plugin or a modified version, integrating it into a paid product or otherwise monetizing the plugin itself requires prior authorization. See [LICENSE](LICENSE) for the full terms.

### Release history

- v0.1.36 — Fixed a bug that sometimes required a manual refresh to see pin changes from another window. Selecting a range of notes and reordering pins are faster in long lists. If you switch workspaces while saving the auto-location setting, the previous workspace’s response can no longer overwrite the setting in the new workspace.
- v0.1.35 — Share SiYuan’s auto-location setting, drag documents into the editor as references, move tabs back into the tree, convert documents and headings, open splits, reorder pins and manage notebooks.
- v0.1.34 — Organize by depth in one go or adjust panes manually. Choose an underline, a dot, or no folder indicator. New notes open without a dialog. Switching a single note between panes and refreshing the tree are faster. Fixed issues with folder creation and adding a child right after renaming its parent.
- [v0.1.33](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.33) — Navigator now reads and saves settings more reliably after your computer wakes from sleep, with fewer error messages. When you reopen Navigator, it restores your last scroll position more accurately.
- [v0.1.32](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.32) — Settings, colors and shortcuts are now saved in your workspace and survive restarts and port changes. Batch color changes are smoother, and settings are grouped into four sections.
- [v0.1.30](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.30) · 2026-12-21 — Added a three-page guide. To see it again, select **Reset tutorial** (重置教程) in settings and save.
