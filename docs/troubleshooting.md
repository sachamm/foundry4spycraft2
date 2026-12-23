# Troubleshooting

## High GPU use or low frame rate

Foundry draws the map (the canvas) many times a second, and that drawing is done by your graphics hardware. On a laptop with integrated graphics, such as Intel Iris or Intel UHD, Foundry's default quality settings commonly keep the GPU near 100% and hold the frame rate well under 60.

We measured this system on a blank scene and found that it adds no drawing work of its own while the table is idle. Nearly all of the load came from Foundry's canvas at Performance Mode High. Those measurements were taken on a desktop graphics card, not on integrated graphics, so treat the steps below as the likely fix rather than a proven one for your machine.

The settings in the first two sections are saved per browser. Each player changes their own, and nobody else is affected.

### Is the canvas the cost?

1. Note the **FPS** number shown under the player list.
2. On Windows, open Task Manager, go to **Performance → GPU** and note the **3D** graph while the Foundry tab is in front.
3. Open the **Settings** tab in the sidebar, choose **Game Settings**, and stay on **Core Settings**.
4. Turn on **Disable Game Canvas**, save, and let Foundry reload. The map disappears; sheets, chat and the sidebar keep working.

If GPU use drops to near zero with the canvas off, the canvas is the cost and the settings below should help. If it stays high, the canvas is not the cause; skip to [Still slow?](#still-slow) Turn **Disable Game Canvas** off again when you are done.

### Player settings

Change one thing at a time and watch the FPS number, so you know what helped. Foundry reloads after some of these.

- **Performance Mode.** In **Core Settings**, set it to **Low** or **Medium**. This is the change most likely to help. Avoid **Maximum** on a laptop.
- **Maximum Framerate.** Lower it to 30. If your FPS already reads below 30, this will not reduce the load, but it still helps once another change has raised your frame rate.
- **Pixel Ratio Resolution Scaling.** Turn it off if you have a high-density screen or use display scaling above 100%. The map looks a little softer and the GPU draws far fewer pixels.
- **Light Source Animation** and **Token Vision Animation.** Turn these off if you still need more.
- **Hardware acceleration.** Foundry shows a warning when the browser has it switched off. In Chrome or Edge, look under **Settings → System**. In Firefox, look under **Settings → General → Performance**. Restart the browser after changing it.
- **The right GPU.** A laptop with two graphics chips may run the browser on the weaker one. On Windows, go to **Settings → System → Display → Graphics**, pick your browser and choose **High performance**. Typing `chrome://gpu` (Chrome, Edge) or `about:support` (Firefox) in the address bar shows which GPU the browser is using.
- **Power.** Plug the laptop in. On Windows, set **Settings → System → Power & battery → Power mode** to **Best performance**. Battery saver modes slow the GPU down.
- **Browser window.** A smaller window, or browser zoom at 100%, means fewer pixels to draw.

### Scene settings for the GC

These affect every player in the scene.

- **Background images.** Keep map images modest. An image several thousand pixels on a side uses a lot of graphics memory on every player's machine. Resize it and save it as WebP before uploading.
- **Fog of War and Token Vision.** Both add work on each frame, and more on a large scene. In the scene's configuration, set the Fog of War **Exploration Mode** to **None** or turn **Token Vision** off for scenes that do not need them.
- **Lights and walls.** Many animated lights on one scene are costly for weaker machines. Remove the ones that are only decoration.
- **Scene size.** Trim empty padding around a map, and split a very large location into several scenes.

### Still slow?

If none of this helps, or GPU use stays high with the canvas disabled, [open an issue](https://github.com/sachamm/foundry4spycraft2/issues) and include:

- GPU model, and whether the machine is a laptop on battery or plugged in
- Operating system, browser and browser version
- Foundry version, system version, and where the game is hosted
- Screen resolution and display scaling
- Your **Performance Mode**, **Maximum Framerate** and **Pixel Ratio Resolution Scaling** settings
- FPS and GPU readings at your usual settings, with the canvas disabled, and at Performance Mode **Low**
- Whether other players on the same scene see the same thing
