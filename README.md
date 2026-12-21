# Two Navigator｜双栏导航

[简体中文](README.zh-CN.md)

Select a folder on the left to see its notes on the right. The two panes scroll independently, so opening a long list keeps the other folders within reach.

![A packing list inside the travel folder](guides/trip.png)

- Drag the divider to resize the panes, or use a single pane on smaller screens.
- On restart, Navigator gives saved scroll positions in visible panes priority. Use the locate button in the footer to jump to the active note.
- With automatic location enabled, Navigator follows you when you switch notes. You can also search titles and keep shortcuts to frequently used notes.
- Right-click a note to use SiYuan’s native menu. Available commands depend on the selection and installed plugins.
- Choose a compact or standard layout and customize icons, text and background colors.

The illustrations show custom colors. By default, icons and colors follow SiYuan’s document tree. Your custom icons and colors take priority.

To keep the current row highlighted when you return to the editor, open Navigator settings and enable **Purple selection and hover (紫色选中与悬停)**. The selected row stays purple. Hovering over another row adds a temporary tint and a thin border. This option is off by default and affects only Navigator.

### Optional Two Toolbox integration

Turn on **Five-level folder icons (五级目录图标)** in Two Toolbox in the same window to show notebook icons, folder icons by actual depth, and guides at the visible indentation in each pane. Leaf documents use a page icon.

Right-click a notebook or document in Navigator and choose **Appearance → Background (外观设置 → 背景)**. Default icons follow the chosen color, with lightness adjusted for contrast. For example, a green folder in a blue notebook gives its descendants green icons while the other branches stay blue.

Each icon uses its own background color first, then the nearest ancestor with a background, then the theme. Zero opacity keeps the color. Choose **Remove background** to inherit again. Only the icon color carries over. To restore the theme’s text color alone, choose **Color → Remove color**.

These colors belong to the current workspace. Compatible versions of Two Toolbox use them in SiYuan’s native tree while keeping row backgrounds intact. Custom emoji and images are preserved. Turning off the tree style restores the original icons. A fallback icon is shown while an image loads.

### Choosing a pane

The first time you click the **N** sidebar button to open Navigator, a three-page guide explains the panes, folder depth and how to switch a document between panes. Startup, automatic sidebar restoration and closing the dock do not trigger it. Select **知道了** on the last page to dismiss it for this workspace. Esc closes it for now.

To replay the guide, turn on **重置教程** in Two Navigator settings and save. If Navigator is visible in this window, the guide opens immediately on page one. Otherwise, it opens the next time you click **N** to open Navigator. Selecting **知道了** or pressing Esc turns the switch off automatically.

By default, unassigned documents in the first two levels below a notebook appear in the directory pane. Deeper documents appear in the notes pane. Click the gear at the bottom left of Navigator, change the first setting (**默认目录层级**) and save. Set it to 0 for manual assignment only. Empty directories stay visible. Manual assignments take priority and never move the original document.

Use the directory header’s More menu to create a notebook. Right-click a document to change its pane. Select “不再提示” and confirm to skip future pane confirmations in either direction. Batch detection still requires review. An unreadable placement marker is flagged in the notes pane and never repaired automatically.

Avoid enabling multiple editions at once. Settings, shortcuts and folder markers are separate for each edition.

Moving or sorting documents and changing icons can alter workspace data. One-step undo is available for eligible moves and sorts. Try these actions on sample notes before reorganizing a large folder.

## Saving preferences

These preferences stay local. Scroll positions are saved after scrolling settles. Force quitting may lose the last unsaved position.

SiYuan stores colors, recent choices, shortcuts, layout and display options in the current local workspace. A new port still uses that workspace. Settings from an older browser address stay untouched and may need to be selected again. Existing SiYuan density, folder depth, welcome and pane confirmation preferences remain in use.

Text and background colors are independent. For simultaneous edits to the same preference, the last valid value saved by SiYuan wins. Shortcut order is a single list. Check the current value before retrying an unconfirmed change. Turning layout memory off and back on starts that group from its default position.

## Installation

Requires SiYuan 3.9.0 or later on desktop or in a desktop browser. The plugin interface is in Simplified Chinese.

Install from the SiYuan community marketplace. For manual installation, extract the contents of `package.zip` directly into `data/plugins/siyuan-two-navigator/` inside your workspace. Restart SiYuan and enable Two Navigator in the downloaded plugins list.

## License

Individuals and companies may use this plugin at work for free. Modification and free redistribution are permitted with the original copyright notice intact. Selling the plugin or a modified version, integrating it into a paid product or otherwise monetizing the plugin itself requires prior authorization. See [LICENSE](LICENSE) for the full terms.
