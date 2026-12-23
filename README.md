## Pick a folder on the left, browse its notes on the right

[简体中文](README.zh-CN.md)

Expand as many notes as you like. The folders on the left stay in place.

![Selecting Travel Plans shows the packing list and other notes on the right](guides/trip.png)

Switch from Travel Plans to Reading Log without losing your place in the folder list.

![Reading Log shows book notes on the right while the folders stay in place](guides/books.png)

These examples use custom colors. By default, Navigator uses the colors of SiYuan’s document tree.

- Scroll each pane independently, drag the divider to resize the panes, or switch to a single pane.
- Search notes by title and pin the ones you use most.

### SiYuan’s native context menu

Right-click a folder or note to create, rename, or move a document.

![Creating a document from the context menu in an earlier version](guides/context.png)

The screenshot shows an older menu. You can now choose **Show in folders** (显示在目录栏) or **Show in notes** (显示在笔记栏).

### Which documents appear on the left?

By default, the first two levels under each notebook appear on the left. Deeper levels appear on the right. Click the gear at the bottom left to change the default folder depth (默认目录层级).

Switching panes from the context menu leaves the document’s content and location intact. Dragging a document can move or reorder it.

After enabling Two Navigator, click **N** in the sidebar. A three-page guide opens the first time.

---

**Dual pane** / **Split view** / **Side-by-side panes**

**Document tree** / **Navigation** / **Folders** / **File explorer**

Requires SiYuan 3.9.0 or later on desktop or in a desktop browser. The plugin interface is in Simplified Chinese.

### Upgrading to 0.1.33

- Reduced bursts of error messages when Navigator reads settings after your computer wakes from sleep.
- Fixed an issue that could prevent Navigator from saving your selection when you clicked a notebook or folder.
- When you use multiple windows, Navigator remembers the last position successfully saved for each folder or notebook.
- Automatically locating a note preserves the position you last scrolled to manually.

### Upgrading from a version earlier than 0.1.32

Before updating, take screenshots of your Navigator settings, notebook and document colors, and shortcuts. **The new version does not import these settings, colors or shortcuts.** Your old data stays in place, and you can set them up again after updating. Navigator still remembers whether you’ve seen the tutorial and selected “Don’t show again.”

SiYuan handles sync when plugin data is included in your sync settings. Your browsing position stays on this device.

### License

Individuals and companies may use this plugin at work for free. Modification and free redistribution are permitted with the original copyright notice intact. Selling the plugin or a modified version, integrating it into a paid product or otherwise monetizing the plugin itself requires prior authorization. See [LICENSE](LICENSE) for the full terms.

### Release history

- [v0.1.33](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.33) — Navigator now reads and saves settings more reliably after your computer wakes from sleep, with fewer error messages. When you reopen Navigator, it restores your last scroll position more accurately.
- [v0.1.32](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.32) — Settings, colors and shortcuts are now saved in your workspace and survive restarts and port changes. Batch color changes are smoother, and settings are grouped into four sections.
- [v0.1.30](https://github.com/iPanTeng/siyuan-two-navigator/releases/tag/v0.1.30) · 2026-12-21 — Added a three-page guide. To see it again, select **Reset tutorial** (重置教程) in settings and save.
