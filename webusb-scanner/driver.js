const SCSI = {
    TEST_UNIT_READY: 0x00,
    INQUIRY: 0x12,
    SEND: 0x2A,
    SET_WINDOW: 0x24,
    SCAN: 0x1B,
    READ: 0x28,
    REQUEST_SENSE: 0x03,
    RESERVE_UNIT: 0x16,
    RELEASE_UNIT: 0x17,
    SEND_DIAGNOSTIC: 0x1D,
};

const USB_STATUS = {
    COMPLETED: 0xFB,
    READ: 0xF9,
    WRITE: 0xF8,
};

class SnapScanDriver {
    constructor(device) {
        this.device = device;
        this.endpointIn = 0;
        this.endpointOut = 0;
    }

    async open() {
        await this.device.open();
        if (this.device.configuration === null) {
            await this.device.selectConfiguration(1);
        }

        // Find bulk endpoints
        const interface_ = this.device.configuration.interfaces[0];
        await this.device.claimInterface(interface_.interfaceNumber);

        for (const endpoint of interface_.alternate.endpoints) {
            if (endpoint.type === 'bulk') {
                if (endpoint.direction === 'in') {
                    this.endpointIn = endpoint.endpointNumber;
                } else if (endpoint.direction === 'out') {
                    this.endpointOut = endpoint.endpointNumber;
                }
            }
        }

        if (!this.endpointIn || !this.endpointOut) {
            throw new Error("Could not find bulk endpoints");
        }
    }

    async usbCmd(cmdArray, dataOut = null, expectedReadLen = 0) {
        const cmd = new Uint8Array(cmdArray);
        const commandCode = cmd[0];

        // 1. Send command to scanner
        await this.device.transferOut(this.endpointOut, cmd);

        // 2. Read status
        let { data: statusData } = await this.device.transferIn(this.endpointIn, 8);
        let tstatus = statusData.getUint8(0);
        let scsiStat = (statusData.getUint8(1) & 0x3E) >> 1;

        if (scsiStat !== 0) {
            throw new Error(`SCSI error: ${scsiStat}`);
        }

        // 3. Send data if expected
        if (dataOut && tstatus === USB_STATUS.WRITE) {
            await this.device.transferOut(this.endpointOut, dataOut);

            // Read status again
            ({ data: statusData } = await this.device.transferIn(this.endpointIn, 8));
            tstatus = statusData.getUint8(0);
        }

        // 4. Receive data if expected
        let resultData = null;
        if (expectedReadLen > 0 && tstatus === USB_STATUS.READ) {
            ({ data: resultData } = await this.device.transferIn(this.endpointIn, expectedReadLen));

            // Read status again
            ({ data: statusData } = await this.device.transferIn(this.endpointIn, 8));
            tstatus = statusData.getUint8(0);
        }

        if (tstatus !== USB_STATUS.COMPLETED) {
            throw new Error(`Transaction failed: 0x${tstatus.toString(16)}`);
        }

        return resultData;
    }

    async inquiry() {
        const cmd = [SCSI.INQUIRY, 0, 0, 0, 120, 0];
        const data = await this.usbCmd(cmd, null, 120);
        return data;
    }

    async testUnitReady() {
        const cmd = [SCSI.TEST_UNIT_READY, 0, 0, 0, 0, 0];
        await this.usbCmd(cmd);
    }

    async waitReady() {
        for (let i = 0; i < 30; i++) {
            try {
                await this.testUnitReady();
                return;
            } catch (e) {
                console.log("Waiting for scanner...", e);
                await new Promise(r => setTimeout(r, 1000));
            }
        }
        throw new Error("Scanner timed out");
    }

    async downloadFirmware(firmwareData) {
        // Based on snapscan-scsi.c: download_firmware
        let bufLength = firmwareData.byteLength;

        const vendorId = this.device.vendorId;
        const productId = this.device.productId;

        // Try to determine actual firmware length from footer if applicable
        if (vendorId === 0x04b8) { // Epson
            // stored at offset 0x64 from end of file
            if (bufLength > 0x64 + 2) {
                const off = bufLength - 0x64;
                const size_l = firmwareData[off];
                const size_h = firmwareData[off + 1];
                const expectedSize = (size_h << 8) + size_l;
                if (expectedSize < bufLength) {
                    console.log(`Detected Epson firmware size: ${expectedSize}`);
                    bufLength = expectedSize;
                }
            }
        } else if (vendorId === 0x06bd) { // Agfa
            // stored at offset 0x5e from end of file
            if (bufLength > 0x5e + 2) {
                const off = bufLength - 0x5e;
                const size_l = firmwareData[off];
                const size_h = firmwareData[off + 1];
                const expectedSize = (size_h << 8) + size_l;
                if (expectedSize < bufLength) {
                    console.log(`Detected Agfa firmware size: ${expectedSize}`);
                    bufLength = expectedSize;
                }
            }
        }
        // Acer usually uses raw files, so we use full length.

        const cmd = new Uint8Array(10);
        cmd[0] = SCSI.SEND;
        cmd[2] = 0x87;
        cmd[6] = (bufLength >> 16) & 0xFF;
        cmd[7] = (bufLength >> 8) & 0xFF;
        cmd[8] = bufLength & 0xFF;

        await this.usbCmd(cmd, firmwareData);
        await this.waitReady();
    }

    async setWindow(mode, dpi) {
        // Simplified SET WINDOW command
        // mode: 'color' or 'gray'
        // dpi: integer

        const cmd = new Uint8Array(10 + 8 + 48); // Command + Header + Descriptor
        cmd[0] = SCSI.SET_WINDOW;
        // Transfer length: 56 (0x38)
        cmd[8] = 56;

        // Header (8 bytes)
        const header = cmd.subarray(10, 18);
        header[7] = 48; // Window descriptor length

        // Window Descriptor (48 bytes)
        const desc = cmd.subarray(18);
        // Resolution
        desc[2] = (dpi >> 8) & 0xFF;
        desc[3] = dpi & 0xFF;
        desc[4] = (dpi >> 8) & 0xFF;
        desc[5] = dpi & 0xFF;

        // TLX, TLY (0)
        // Width, Length (A4 approx at 300dpi is 2480x3508)
        // We'll set a default area, say 4x4 inches for simplicity or 8.5x11
        const width = Math.floor(8.5 * dpi);
        const height = Math.floor(11 * dpi);

        desc[14] = (width >> 24) & 0xFF;
        desc[15] = (width >> 16) & 0xFF;
        desc[16] = (width >> 8) & 0xFF;
        desc[17] = width & 0xFF;

        desc[18] = (height >> 24) & 0xFF;
        desc[19] = (height >> 16) & 0xFF;
        desc[20] = (height >> 8) & 0xFF;
        desc[21] = height & 0xFF;

        desc[22] = 128; // Brightness
        desc[24] = 128; // Contrast

        if (mode === 'color') {
            desc[25] = 0x05; // Multi-level RGB
            desc[26] = 8;    // 8 bits per pixel
        } else {
            desc[25] = 0x02; // Grayscale
            desc[26] = 8;
        }

        desc[42] = 0x40; // Operation mode (no preview)

        await this.usbCmd(cmd.subarray(0, 10), cmd.subarray(10));

        return { width, height };
    }

    async scan() {
        const cmd = [SCSI.SCAN, 0, 0, 0, 0, 0];
        await this.usbCmd(cmd);
    }

    async readImageBlock(expectedBytes) {
        const cmd = new Uint8Array(10);
        cmd[0] = SCSI.READ;
        cmd[6] = (expectedBytes >> 16) & 0xFF;
        cmd[7] = (expectedBytes >> 8) & 0xFF;
        cmd[8] = expectedBytes & 0xFF;

        return await this.usbCmd(cmd, null, expectedBytes);
    }
}
