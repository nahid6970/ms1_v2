# Color Field Role Icons and Picker Button

Use this guide when adding a color picker to an application's text-based color fields. The goal is to make each field's purpose clear at a glance, keep the existing form layout stable, and let users choose a color visually without losing the ability to type CSS color values.

## Desired appearance

- Put a small, meaningful role icon inside the **left** side of each color field.
- Put a compact palette button inside the **right** side of the same field. Clicking it opens the platform's native color picker when available.
- Keep both controls visually inside the field. They should not become extra flex/grid children or change the field's width, height, row count, or alignment.
- Use the project's existing colors and control style. Keep the role icon quiet and legible; give the palette button a clear hover and keyboard-focus state.
- Leave enough input padding on both sides so text cannot run beneath either icon.

## Use a distinct icon for each role

Choose the role from the field's label, placeholder, identifier, or explicit metadata. Match more specific roles before generic ones. In particular, check **item background** before **background**, and check background/border/hover before the generic word “color.”

Suggested mapping:

| Field purpose | Icon idea |
| --- | --- |
| Background / BG | Filled surface, panel, or landscape inside a square |
| Item background / Item BG | Layered cards or tiles; visibly different from the general background icon |
| Foreground / text / FG | Letter or text glyph |
| Border | Outlined square or frame |
| Hover | Pointer/cursor or interaction glyph |
| Other color | Palette or color wheel |

Icons should remain recognizable at the small size used in a text field. Prefer one consistent icon family and stroke weight. Add a tooltip/title and accessible name for the palette button; mark a purely decorative role icon as hidden from assistive technology, or give it an accessible label if it conveys information unavailable elsewhere.

## Implementation requirements

1. Inspect the project's existing form components, styles, and color-preview behavior first. Reuse its framework and native picker conventions; do not assume a particular library or rewrite the form.
2. Identify all relevant color fields, including add/edit/settings forms and fields rendered dynamically. Prefer explicit metadata or a centralized role map over brittle guesses where possible.
3. Place the controls using a layout-safe overlay approach. A positioned field container or equivalent can host absolute-positioned icons. Do not wrap fields in a way that changes flex/grid sizing, and do not append controls as ordinary layout children.
4. Add left and right input padding so typed values remain visible. Keep sizing consistent across fields, including a color field beside a non-color field.
5. Let users continue typing CSS color values. The native picker commonly returns a hex value; when opening it, convert supported current values (such as named colors or `rgb(...)`) to a valid picker value. Define a sensible fallback for values the native picker cannot represent, such as `transparent`.
6. When a picker selection is made, write it back to the original text field and trigger the same input/change path used by manual edits so previews, validation, and saving continue to work.
7. Support dynamically opened forms and reposition overlays after layout changes such as resize. Avoid creating duplicate icons when a form is processed more than once.
8. Keep normal keyboard navigation intact. The role icon is decorative; the palette button should be keyboard accessible, and adding it must not hijack Tab or other existing shortcuts.

## Avoid

- Replacing the text input with a native color input; users should still be able to enter CSS color strings.
- Using the same role icon for background and item background.
- Changing field widths or row layouts to make room for the controls.
- Using an unstyled, oversized, or visually dominant picker button.
- Treating every field containing “color” as foreground before checking more specific roles.
- Adding picker behavior to fields that are not color values, such as border radius or font size.

## Review checklist

- Every intended color field has a role icon on the left and a palette button on the right.
- Background, item background, foreground, border, and hover are distinguishable.
- Field widths, row alignment, and responsive layout match the existing form.
- Clicking the palette opens a picker; selecting a color updates the correct field and its preview.
- Manually typing a color still works, and repeated/dynamic form rendering does not duplicate controls.
- Buttons and icons have appropriate hover, focus, and accessible behavior.
