# App Store artwork

The app image is an AI-generated photographic illustration of an HmIP-SRH
window handle sensor in a sunlit home, created with the built-in image generation
tool on 2026-12-21. It is not a photograph of a tested physical installation.

Exports use the same composition in opaque sRGB PNG format:

- `assets/images/small.png`: 250 × 175
- `assets/images/large.png`: 500 × 350
- `assets/images/xlarge.png`: 1000 × 700

Exports were resampled with Sharp using Lanczos3 and a centred 10:7 crop.
The tracked xlarge image is the project master.

Manufacturer images were supplied as visual references for product geometry and
mounting, not as the background or a pasted product cutout:

- [HmIP-SRH product page](https://homematic-ip.com/en/product/window-handle-sensor)
- [White sensor product reference](https://homematic-ip.com/sites/default/files/styles/original_webp/public/images/Produktbild_Fenstergriffsensor%20weiss.png.webp?itok=Lh7aC-co)
- [Installation reference](https://homematic-ip.com/sites/default/files/styles/original_webp/public/images/035_HmIP_Mood_Stills.jpg.webp?itok=8uFsKjYL)

Manufacturer reference images remain the property of their respective owners and
are not bundled with the app. The original project icon and driver graphics are
unchanged.

The composition follows the image requirements in the
[Homey App Store guidelines](https://apps.developer.homey.app/app-store/guidelines#1.4.-images):
a photographic scene representing the app's purpose, without added text, Homey
branding, interface screenshots or a logo used as the main image.

## Generation prompt

```text
Use case: photorealistic-natural.
Asset type: Homey App Store hero image for the HomeMatic CCU-Jack app, landscape 10:7 composition, intended exports 1000x700, 500x350 and 250x175.
Primary request: create an original, polished photographic smart-window scene. A white European tilt-and-turn window with an accurately mounted white Homematic IP HmIP-SRH window handle sensor is the clear main subject. Warm natural daylight, softly blurred leafy green garden beyond the glass, a restrained welcoming contemporary home interior, a small soft out-of-focus blue fabric accent at the far edge. Clean and calm, rich photographic depth and real material detail, never a flat graphic.
Input images: image 1 is the manufacturer's unmounted sensor product reference, ONLY to establish sensor geometry and details; image 2 is the manufacturer's installation reference, ONLY to understand how the sensor fits behind the handle. Create a different original scene, camera composition and background. Do not copy the second reference's setting.
Subject geometry: the HmIP-SRH is a slim white rectangular backplate approximately 32mm wide, 143mm tall, 16mm thick, rounded bottom corners. The ordinary handle's oval rosette covers the upper mounting portion and its holes. The sensor extends below the rosette with a subtle vertical battery-cover seam and a tiny square blue-outlined pairing button near the bottom right. The sensor is one integrated backplate behind the handle, never a separate magnetic contact block. Use a white handle pointing straight UP in the tilted-window position so the sensor's lower battery housing and blue square button are clearly visible. Anatomically and mechanically plausible single handle, no exposed mounting holes or loose parts. Window may be tilted very slightly; do not make exaggerated gaps.
Composition: a tight interior three-quarter close-up with only slight perspective. Handle and sensor together occupy roughly 60 percent of image height, around the middle-right of the composition, wholly visible with ample margins for a 10:7 crop. White window sash, glass and blurred garden give context on the left. Retain enough contrast and modelling shadows around the white hardware to read at 250x175. No distracting second devices.
Lighting: soft warm morning daylight, natural shadows, balanced exposure, subtle glass reflections, premium editorial photography, realistic matt plastic and painted window finish.
Constraints: no people, no added text, no wordmarks, no watermarks, no logos or Homey devices, no phones or UI, no illustrations, no neon graphics or radio-wave overlays, no visible branding except the sensor's physical small square blue-outlined button. Opaque full-bleed photographic background.
```

## Perspective correction

The artwork was edited with the built-in image generation tool so the sensor,
handle and rosette share the moving sash's inclination. The handle still points
up along the tilted sash. The surrounding scene is preserved.

```text
Use case: precise-object-edit.
Edit target: the supplied HomeMatic app hero image.
Make one local mechanical-perspective correction: the white HmIP-SRH sensor and the entire white upward-pointing window handle assembly must be rigidly attached to the slightly tilted moving window sash, and share its exact inclination and perspective.
The moving sash/glass edge to the LEFT of the sensor slopes toward the RIGHT as it rises (approximately 3–4 degrees clockwise from upright). Match the long axis of the SRH sensor body, its battery-cover seam, handle rosette and upward-pointing handle to that same line. At present the hardware is vertical even though the sash is inclined. Correct the hardware so its TOP shifts to the RIGHT relative to its bottom, parallel to the adjacent sloping moving sash/glass edge. Treat the rosette, handle and entire SRH backplate as one rigid assembly, with one common coherent orientation. The sensor's lower button, battery-cover seam and handle details must follow the same plane and perspective. The sensor remains attached flush to the moving sash, not the stationary outer frame.
Keep the handle pointing UP along the tilted sash: the window is in the tilted-open ventilation position. Do not rotate the handle into the horizontal or down position.
Preserve everything else as closely as possible: exact overall crop and 10:7 aspect ratio, existing window frame/sash inclination and opening, garden, vase, flowers, blue fabric, lighting, white device dimensions and design, blue square button, material textures, shadows and photographic style. Adjust only necessary contact shadows and small mounting-surface areas to integrate the corrected assembly. No additional objects, text or branding. Opaque full-bleed photographic background.
```

## Sensor alignment refinement

A second local edit reduced the SRH casing's inclination to match the already
aligned handle, keeping the handle's position and orientation.

```text
Use case: precise-object-edit.
Edit target: the supplied photographic smart-window app image.
Make ONLY a very small alignment correction to the white HmIP-SRH sensor casing BELOW and BEHIND the handle rosette. The handle is already correctly aligned with the tilted window sash and MUST NOT MOVE OR CHANGE.
The SRH body is currently slightly too slanted: its bottom leans too far left relative to its top. Straighten the SRH casing by approximately 1.5–2 degrees counterclockwise, pivoting at the casing's top where it meets the handle rosette. In the 1000x700 input, this means shifting the sensor's BOTTOM about 7–9 pixels to the RIGHT while keeping its TOP in place. The casing's long edges and its battery-cover seam must end up PARALLEL to the long straight sides of the existing upward-pointing handle, with the same subtle inclination as the adjacent tilted moving window sash, about 3 degrees top-leaning-right from vertical. Do not straighten the sensor all the way to vertical. The intended correction is small, not a new composition.
Maintain the same dimensions, shape and details of the SRH: lower battery-cover seam, two tiny raised marks, tiny blue-outlined square button; transform those details coherently with the casing. Adjust only its contact shadow and the tiny bit of exposed mounting surface needed to fit the corrected position. Do not introduce any extra sensor or seams.
Preserve EXACTLY the handle position, shape, upward orientation, rosette, window frame, existing sash tilt, crop, garden, vase, flowers, blue fabric, lighting, textures and photographic style. No changes outside the SRH casing and its immediate contact shadow. No text or branding, opaque image, same landscape 10:7 composition.
```



