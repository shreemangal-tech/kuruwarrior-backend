# App version and update controls

Current Android version: **0.0.6**, internal version code **402**. The backend defaults to minimum code 402 and latest code 402, requiring an update from 0.0.5 (code 401). API package version 4.0.0 is independent of the Android display version.

Android calls `/api/app/version` before health/authentication sync on startup and whenever the activity resumes. While checking it covers app controls. A successful required-update response displays a blocking prompt without a Later action. Optional updates can be dismissed. If the request fails, offline access remains available; this mechanism does not guarantee invalidating a device that cannot reach the backend.

Railway environment variables override the code defaults:

| Variable | Current release | Next release example |
| --- | --- | --- |
| `MIN_VERSION_CODE` | `402` | `403` to require an update from 402 |
| `LATEST_VERSION_CODE` | `402` | `403` |
| `LATEST_VERSION_NAME` | `0.0.6` | `0.0.7` |
| `PLAY_STORE_URL` | Actual published store/download HTTPS URL | New release download destination |
| `UPDATE_CHANGELOG` | Release notes | New release notes |

For the next optional update, keep minimum 402 and set latest 403. To invalidate installed code 402, set minimum 403 only after the replacement is downloadable. Version names are labels; comparisons use integer version codes. Replacements must use the same application ID and compatible signing credentials for an in-place Android update.

The update button opens the backend's HTTPS URL, with a market-link fallback. The default URL points to Google Play; APK download hosting has not been configured by this change. No new release or download page is automatically published when these variables change.

Local HTTP tests cover obsolete/current/newer versions. Live Railway configuration, a phone relaunch, and the actual download/install flow still require validation after deployment.
