const firmwareInput = document.getElementById('firmware-file');
const modeSelect = document.getElementById('scan-mode');
const dpiSelect = document.getElementById('scan-dpi');
const scanButton = document.getElementById('scan-button');
const statusDiv = document.getElementById('status');
const resultContainer = document.getElementById('result-container');
const scannedImage = document.getElementById('scanned-image');
const downloadLink = document.getElementById('download-link');

let driver = null;

function setStatus(msg) {
    statusDiv.textContent = msg;
    console.log(msg);
}

scanButton.addEventListener('click', async () => {
    try {
        if (!firmwareInput.files[0]) {
            alert("Please select a firmware file first.");
            return;
        }

        const device = await navigator.usb.requestDevice({
            filters: [
                { vendorId: 0x06bd }, // Agfa
                { vendorId: 0x04a5 }, // Acer
                { vendorId: 0x04b8 }  // Epson
            ]
        });

        scanButton.disabled = true;
        setStatus("Connecting...");

        driver = new SnapScanDriver(device);
        await driver.open();

        setStatus("Uploading firmware...");
        const firmwareBuffer = await firmwareInput.files[0].arrayBuffer();
        await driver.downloadFirmware(new Uint8Array(firmwareBuffer));

        setStatus("Configuring scan...");
        const mode = modeSelect.value;
        const dpi = parseInt(dpiSelect.value);
        const { width, height } = await driver.setWindow(mode, dpi);

        setStatus("Scanning...");
        await driver.scan();

        setStatus("Reading image data...");
        // This is a very simplified reading loop.
        // Real scanners might require multiple reads and have chroma offsets.
        const bytesPerPixel = (mode === 'color' ? 3 : 1);
        const totalBytes = width * height * bytesPerPixel;
        const imageData = new Uint8ClampedArray(totalBytes);

        let bytesRead = 0;
        const blockSize = 63488; // 62KB, close to SANE's default

        while (bytesRead < totalBytes) {
            const toRead = Math.min(blockSize, totalBytes - bytesRead);
            const block = await driver.readImageBlock(toRead);
            if (block) {
                imageData.set(new Uint8Array(block.buffer), bytesRead);
                bytesRead += block.byteLength;
                setStatus(`Reading image data... ${Math.round(bytesRead / totalBytes * 100)}%`);
            } else {
                break;
            }
        }

        setStatus("Processing image...");
        displayImage(imageData, width, height, mode);
        setStatus("Scan complete!");
        resultContainer.classList.remove('hidden');

    } catch (err) {
        console.error(err);
        setStatus("Error: " + err.message);
    } finally {
        scanButton.disabled = false;
    }
});

function displayImage(data, width, height, mode) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(width, height);

    if (mode === 'color') {
        // RGB to RGBA
        for (let i = 0; i < width * height; i++) {
            imgData.data[i * 4] = data[i * 3];     // R
            imgData.data[i * 4 + 1] = data[i * 3 + 1]; // G
            imgData.data[i * 4 + 2] = data[i * 3 + 2]; // B
            imgData.data[i * 4 + 3] = 255;             // A
        }
    } else {
        // Gray to RGBA
        for (let i = 0; i < width * height; i++) {
            const val = data[i];
            imgData.data[i * 4] = val;
            imgData.data[i * 4 + 1] = val;
            imgData.data[i * 4 + 2] = val;
            imgData.data[i * 4 + 3] = 255;
        }
    }

    ctx.putImageData(imgData, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    scannedImage.src = dataUrl;
    downloadLink.href = dataUrl;
}
