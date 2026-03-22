# WebUSB SnapScan Scanner SPA

This is a WebUSB-based single-page application (SPA) for Agfa SnapScan and compatible scanners. It is based on the SANE SnapScan USB driver.

## Features

- WebUSB device connection.
- Firmware upload support for Agfa, Acer, and Epson scanners.
- Configurable scan mode (Color, Grayscale).
- Configurable resolution (DPI).
- Local saving of the scanned image.

## How to Use

1. **Serve the application:**
   Since WebUSB requires a secure context (HTTPS) or `localhost`, you must serve these files.
   For example, using Python:
   ```bash
   cd webusb-scanner
   python3 -m http.server 8000
   ```
   Then open `http://localhost:8000` in a Chrome-based browser.

2. **Select Firmware:**
   Pick the correct `.bin` firmware file for your scanner model.

3. **Configure Scan:**
   Choose between Color/Grayscale and select your desired DPI.

4. **Connect & Scan:**
   - Click "Connect & Scan".
   - A browser dialog will appear. Select your scanner from the list.
   - The application will upload the firmware and start the scanning process.

5. **Save Results:**
   Once the scan is complete, the image will appear on the page. Click "Download Image" to save it to your computer.

## Implementation Details

- **`driver.js`**: Contains the `SnapScanDriver` class which implements the SCSI-over-USB protocol and firmware upload logic.
- **`app.js`**: Handles the UI interactions and orchestrates the scanning process using the driver.
- **`index.html`**: The UI structure and styling.

## Supported Devices

The application uses WebUSB filters for Agfa (0x06bd), Acer (0x04a5), and Epson (0x04b8) vendor IDs.
