# Trail Poolpe

A Firefox extension that sends the [Komoot](https://www.komoot.com) routes **you choose** where you need them, in one click: to your Garmin device, and their start to the Waze app.

The name comes from *poulpe*, French for octopus: one route, and a tentacle for each service.

<p>
  <img src="docs/button.png" alt="Panel with the buttons “Send to Forerunner 255”, “Choose another device” and “Save start to Waze app”" width="280">
  <img src="docs/settings.png" alt="Settings with the default device, the departure for Waze and the language" width="300">
</p>

## Why?

Komoot can sync with Garmin Connect, but it sends all your saved routes, and the Komoot app on the watch lists them all too. There is no way to pick only a few.

With this extension, you keep as many saved routes as you like on Komoot, and only the ones you send end up in the **Courses** menu of your device. And to drive to the start, there are no coordinates to copy: the trip is waiting in Waze on your phone.

## Features

- A **Send to my watch** button on every Komoot route page
- An optional default device, and a discreet button to choose another one
- A **Save start to Waze app** button, to drive to the first point of the route
- No duplicates: sending an unchanged route again reuses the same Garmin course
- Available in English, French and German. It follows the language of Firefox, and you can change it in the settings
- No account, no tracking, and no password to enter

## Installation

Requires Firefox 140 or later on a computer.

### Try it

The extension stays until you close Firefox.

1. Download this repository.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and select `extension/manifest.json`.

### Install it permanently

Firefox only keeps extensions signed by Mozilla. Signing is free:

1. In `extension/manifest.json`, replace the `id` with one of your own, such as `trail-poolpe@your-name`.
2. Run `npm run build` to create `dist/trail-poolpe.zip`.
3. Submit this file on [addons.mozilla.org](https://addons.mozilla.org/developers/), choosing to distribute it **on your own**.
4. Download the signed `.xpi` file and open it with Firefox.

To update it later, increase `version` in `extension/manifest.json` and repeat these steps.

## Usage

1. Sign in to Komoot and [Garmin Connect](https://connect.garmin.com) in Firefox.
2. Open a route on Komoot and click **Send to my watch**.
3. Sync your device, then open **Navigation → Courses** on it.

### Drive to the start with Waze

Sign in to the [Waze web map](https://www.waze.com/live-map) once, with the same account as on your phone. Then click **Save start to Waze app** on a route: the trip to its first point is saved to your account. Open Waze on your phone to find it.

Waze needs a departure to save a trip. The extension uses a default one, since the app starts from your actual position. You can set another one in the settings.

If Waze finds no way to drive to the start, the extension looks for the closest road that can be reached by car, and tells you how far it is from the start.

### Default device

To always use the same device, click the extension icon, then **Find my devices**, and choose your default device.

> [!TIP]
> Turn off the Courses sync in your [Komoot connections](https://www.komoot.com/account/connections). Otherwise, Komoot keeps sending all your saved routes to Garmin.

## How it works

To send a route to your Garmin device:

1. The extension reads the route from Komoot and converts it to GPX.
2. It creates a private course from it in Garmin Connect, using a tab opened in the background.
3. It asks Garmin Connect to send this course to your device at the next sync.

To save the start to Waze, it opens the Waze web map in the background with the first point of the route as the destination, then saves the trip to your account.

### Privacy

The extension uses the sessions already open in Firefox. It never reads or stores your passwords. Routes go only from Komoot to Garmin Connect. Waze receives only the coordinates of the start and of the departure, and only when you click its button. If Waze finds no way to get there, the same coordinates are sent to the public [OSRM](https://project-osrm.org) routing service, based on OpenStreetMap, to find the closest road. In the browser, it stores your settings (including the Waze departure, if you set one), the list of your devices, and which routes were already sent.

### Limitations

- Komoot and Garmin have no public API for this, so the extension uses the internal ones of their websites. For Waze, it clicks the **Save to app** button of the web map for you. It may **stop working at any time** if they change. Check that their terms of use suit you.
- If you edit a route on Komoot and send it again, a new course is created. Delete the old one in Garmin Connect.
- Waze sometimes refuses requests, and then wrongly says that there is no way to drive to your destination. The extension tells you when this happens.
- All the devices of your Garmin account are listed, including those that cannot use courses.

## Development

The extension is plain JavaScript, with no dependencies and no build step. The tests need Node.js 22 or later, and the end-to-end test also needs Firefox.

```sh
npm test           # unit tests
npm run test:e2e   # real headless Firefox, with fake Komoot, Garmin, Waze and OSRM servers
npm run build      # creates the zip file (needs the zip command)
```

| Path | Role |
| --- | --- |
| `extension/content.js` | Panel shown on Komoot route pages |
| `extension/background.js` | Opens Garmin Connect and Waze, and remembers the sent routes |
| `extension/lib/garmin-page.js` | Requests made from the Garmin Connect page |
| `extension/lib/waze-page.js` | Saves the trip from the Waze page |
| `extension/lib/gpx.js` | Route URLs and GPX creation |
| `extension/lib/i18n.js` | Interface texts |
| `extension/popup.*` | Settings |

To add a language, add its texts to `extension/lib/i18n.js`, its name to `extension/popup.html`, and its description to `extension/_locales`.

### Releasing

Publishing a GitHub release submits the new version to Firefox Add-ons (see `.github/workflows/publish.yml`):

1. Increase `version` in `extension/manifest.json`, then commit and push.
2. Publish a GitHub release whose tag is that version, such as `v1.7.0`. Its notes are also used on Firefox Add-ons.

The first version must be submitted by hand. The workflow then needs two repository secrets, `AMO_API_KEY` and `AMO_API_SECRET`, from the [API keys page](https://addons.mozilla.org/developers/addon/api/key/). Pre-releases are not submitted.

## Credits

The sequence of Garmin Connect requests is based on [gccli](https://github.com/bpauli/gccli) by Burkhard Pauli (MIT License).

This is an unofficial project, not affiliated with or endorsed by Komoot, Garmin or Waze. Their names are trademarks of their respective owners.

## License

[MIT](LICENSE)
