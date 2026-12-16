# Import from photo apps

Hawalius makes a trip from the photo files themselves: where and when each was taken. So the one thing that matters
when you get photos out of a photo app is that they keep that information. Export the photos from a trip, then press
**+** (New trip) and choose all of them, or drop the folder in. Nothing is uploaded until you save.

Two rules for every app:

- **JPEG, not HEIC.** Most browsers can't read HEIC (Apple's default since 2017; Safari can). Export as JPEG, or set
  your iPhone to Settings, Camera, Formats, Most Compatible for future photos.
- **Keep the location.** Most apps can leave it out of exports. Where there's a choice, include it. You choose later
  how precisely other people see it (exact, about 50 m, or hidden); you and your collaborators always see it exactly.

## Apple Photos (Mac)

1. Select the trip's photos (or an album, or a day in Library).
2. File, Export, Export N Photos.
3. Photo Kind: **JPEG**. Size: Full Size or Large. Tick **Location Information**.
4. Export to a folder, then choose everything in it in the New trip guide.

"Export Unmodified Original" keeps the camera's own file, which for an iPhone is usually HEIC: convert those first,
or use the steps above. [Apple's guide to exporting](https://support.apple.com/guide/photos/pht6e157c5f/mac).

## iCloud Photos (on the web, or Windows)

On icloud.com/photos, select the photos, then the download button. Choose **Most Compatible** (JPEG) rather than
Unmodified Original if you get the choice. Locations stay in the files.

## Google Photos (Takeout)

Google Photos keeps where and when a photo was taken partly in its own records rather than in the file, so a plain
download can lose it. Google Takeout includes those records as a small `.json` file beside each photo, and Hawalius
reads them.

1. Go to [takeout.google.com](https://takeout.google.com), Deselect all, then tick **Google Photos**.
2. "All photo albums included": choose just the album or the year folders you want, to keep the download small.
3. Export once, as .zip. Download the zips when Google emails you, and unzip them all into one folder.
4. In the New trip guide, choose the trip's photos **and** their `.json` files (selecting everything in the album
   folder is simplest). The guide matches each photo to its file, including `IMG_1234.jpg.supplemental-metadata.json`
   (Takeout's newer name), shortened names, `IMG_1234(1).jpg` duplicates and `-edited` copies.

The file's own GPS and date always win; the `.json` only fills gaps. Takeout gives the time as UTC, so Hawalius works
out the local time from the photo's longitude, which puts it on the right day. If a camera's clock was wrong, fix it in
the guide's Camera clocks.

## Amazon Photos

On the web (amazon.com/photos) or in the desktop app, select the photos or an album, then Download. You get a zip of
the original files, with their location. Unzip it and choose the photos.

## OneDrive and Samsung Gallery

Samsung Gallery's OneDrive sync keeps the original files, with their location, in a Samsung Gallery folder under
Pictures. On onedrive.com, select the photos and Download (several come as a zip), or use the OneDrive folder on your
computer. Choose the photos as they are.

If location tagging was off in the Samsung Camera app (Settings, Location tags) the photos never had a location:
see the next section.

## Phones, cameras and chat apps

- **Straight off a phone or camera:** copy the files over (a cable, AirDrop, Image Capture on a Mac, the Photos app
  on Windows) and choose them. Use the original files, not screenshots.
- **WhatsApp, Messenger and most chat apps** remove the location and often the date. The guide files photos with no
  location by time, between the stops either side, and lets you place the rest by hand. From the command line,
  `npm run photos` takes a folder named after a stop instead (`photos/<trip id>/<stop id>/`).
- **Cameras without GPS:** the same, by time. Set the camera's clock right first, or fix it in the guide.

## From the command line

`npm run photos` (see [Add photos](../README.md#add-photos)) reads the same things: drop an unzipped Takeout album, with
its `.json` files, into `photos/<trip id>/` and it uses them where a photo has no location or date of its own.
