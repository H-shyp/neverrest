#include <Adafruit_TinyUSB.h>
#include <Wire.h>
#include <bluefruit.h>
#include <nrf_soc.h>
#include "Log.h"

namespace {
constexpr uint8_t kPulseAddress = 0x57;
constexpr uint8_t kImuAddress = 0x6a;
constexpr uint32_t kSampleMs = 4000;
constexpr uint32_t kImuMs = 40;
constexpr uint32_t kRelative = 0x80000000u;
constexpr uint8_t kVersion = 1;
constexpr uint8_t kLive = 1, kRecord = 2, kEnd = 3;

const uint8_t serviceUuid[] = {0x11,0xe8,0x4f,0x22,0xd6,0xf9,0x63,0xb3,0xf2,0x41,0xa0,0x8c,0xe0,0x26,0x34,0x3b};
const uint8_t dataUuid[] = {0x11,0xe8,0x4f,0x22,0xd6,0xf9,0x63,0xb3,0xf2,0x41,0xa0,0x8c,0xe1,0x26,0x34,0x3b};
const uint8_t controlUuid[] = {0x11,0xe8,0x4f,0x22,0xd6,0xf9,0x63,0xb3,0xf2,0x41,0xa0,0x8c,0xe2,0x26,0x34,0x3b};
BLEService service(serviceUuid);
BLECharacteristic packets(dataUuid);
BLECharacteristic control(controlUuid);
Log logbook;

struct Command {
  uint32_t value;
  uint32_t stream;
  uint16_t conn;
  uint8_t op;
};
QueueHandle_t commands;
uint32_t lastMs, imuAt, sampleAt, batteryAt, txAt;
uint64_t elapsedMs = 0;
int64_t unixOffset = 0;
uint32_t bootFirst;
uint32_t ramStream;
uint32_t motionSum = 0;
uint16_t motionSamples = 0;
uint16_t mv = 0;
bool imuReady = false, pulseReady = false;
uint32_t transferFirst = 0, transferNext = 0, transferLast = 0, transferStream = 0;
uint16_t transferConn = BLE_CONN_HANDLE_INVALID;
uint32_t livePending = 0;

void put32(uint8_t* out, uint32_t value) {
  for (uint8_t i = 0; i < 4; ++i) out[i] = value >> (i * 8);
}
uint32_t get32(const uint8_t* in) {
  return uint32_t(in[0]) | uint32_t(in[1]) << 8 | uint32_t(in[2]) << 16 | uint32_t(in[3]) << 24;
}
void put16(uint8_t* out, uint16_t value) {
  out[0] = value;
  out[1] = value >> 8;
}

uint32_t randomStream() {
  uint32_t value = 0;
  for (uint8_t attempt = 0; attempt < 20 && !value; ++attempt) {
    sd_rand_application_vector_get(reinterpret_cast<uint8_t*>(&value), sizeof(value));
    if (!value) delay(2);
  }
  return value ? value : (NRF_FICR->DEVICEID[0] ^ micros()) | 1;
}

bool writeRegister(TwoWire& bus, uint8_t address, uint8_t reg, const uint8_t* bytes, uint8_t count) {
  bus.beginTransmission(address);
  bus.write(reg);
  bus.write(bytes, count);
  return bus.endTransmission() == 0;
}

bool readRegister(TwoWire& bus, uint8_t address, uint8_t reg, uint8_t* bytes, uint8_t count) {
  bus.beginTransmission(address);
  bus.write(reg);
  if (bus.endTransmission() != 0) return false;
  const uint8_t returned = bus.requestFrom(address, count);
  for (uint8_t i = 0; i < returned; ++i) bytes[i] = bus.read();
  return returned == count;
}

bool startPulse() {
  const uint8_t start[] = {0, 1};
  return writeRegister(Wire, kPulseAddress, 0x20, start, sizeof(start));
}

bool startImu() {
  uint8_t id;
  if (!readRegister(Wire1, kImuAddress, 0x0f, &id, 1) || id != 0x6a) return false;
  const uint8_t bduAndIncrement = 0x44;
  const uint8_t accel26Hz2g = 0x20;
  return writeRegister(Wire1, kImuAddress, 0x12, &bduAndIncrement, 1)
      && writeRegister(Wire1, kImuAddress, 0x10, &accel26Hz2g, 1);
}

int16_t axis(const uint8_t* bytes) {
  return int16_t(uint16_t(bytes[0]) | uint16_t(bytes[1]) << 8);
}

void measureMotion() {
  uint8_t sample[6];
  if (!imuReady || !readRegister(Wire1, kImuAddress, 0x28, sample, sizeof(sample))) return;
  const float x = axis(sample);
  const float y = axis(sample + 2);
  const float z = axis(sample + 4);
  const float mg = sqrtf(x*x + y*y + z*z) * 0.061f;
  motionSum += lroundf(fabsf(mg - 1000));
  ++motionSamples;
}

uint8_t measurePulse() {
  if (!pulseReady) {
    pulseReady = startPulse();
    return 0;
  }
  uint8_t sample[8];
  if (!readRegister(Wire, kPulseAddress, 0x0c, sample, sizeof(sample))) {
    pulseReady = false;
    return 0;
  }
  const uint32_t bpm = uint32_t(sample[2]) << 24 | uint32_t(sample[3]) << 16
                    | uint32_t(sample[4]) << 8 | sample[5];
  return bpm >= 25 && bpm <= 240 ? bpm : 0;
}

uint16_t batteryVoltage() {
  analogRead(PIN_VBAT);
  uint32_t raw = 0;
  for (uint8_t i = 0; i < 4; ++i) raw += analogRead(PIN_VBAT);
  const uint16_t voltage = (raw * 5328u + 8190u) / 16380u;  // 1.8 V reference × 2.96 divider.
  return voltage >= 2500 && voltage <= 4500 ? voltage : 0;
}

uint8_t batteryPercent(uint16_t voltage) {
  if (!voltage) return 255;
  const uint16_t volts[] = {3300, 3600, 3700, 3820, 3950, 4100, 4200};
  const uint8_t level[] = {0, 8, 22, 50, 72, 91, 100};
  if (voltage <= volts[0]) return 0;
  for (uint8_t i = 1; i < sizeof(level); ++i) {
    if (voltage <= volts[i]) {
      return level[i-1] + uint32_t(voltage-volts[i-1])*(level[i]-level[i-1])/(volts[i]-volts[i-1]);
    }
  }
  return 100;
}

uint32_t timestamp(uint32_t stamp, uint32_t seq) {
  if (!(stamp & kRelative)) return stamp;
  if (!unixOffset || seq < bootFirst) return 0;
  return uint32_t(unixOffset + (stamp & ~kRelative));
}

bool notify(uint16_t conn, uint8_t type, uint32_t seq, uint32_t time, const Record& record) {
  uint8_t bytes[20]{type, kVersion};
  put32(bytes + 2, seq);
  put32(bytes + 6, time);
  bytes[10] = record.bpm;
  put16(bytes + 11, record.motion);
  bytes[13] = record.battery;
  put16(bytes + 14, record.mv);
  put32(bytes + 16, logbook.stream());
  return packets.notify(conn, bytes, sizeof(bytes));
}

void receive(uint16_t conn, BLECharacteristic*, uint8_t* bytes, uint16_t count) {
  if (count != 10 || bytes[1] != kVersion) return;
  Command command{get32(bytes + 2), get32(bytes + 6), conn, bytes[0]};
  xQueueSend(commands, &command, 0);
}

void applyCommands(uint16_t handle) {
  Command command;
  while (xQueueReceive(commands, &command, 0) == pdTRUE) {
    if (command.op == 3) {
      transferConn = BLE_CONN_HANDLE_INVALID;
      continue;
    }
    if (command.conn != handle || handle == BLE_CONN_HANDLE_INVALID) continue;
    if (command.op == 1 && command.value >= 1700000000u && command.value < kRelative) {
      unixOffset = int64_t(command.value) - elapsedMs / 1000;
    }
    if (command.op == 2) {
      transferFirst = logbook.first();
      transferLast = logbook.last();
      const uint32_t since = command.stream == logbook.stream() && command.value <= transferLast ? command.value : 0;
      transferNext = max(transferFirst, since + 1);
      transferConn = handle;
      transferStream = logbook.stream();
    }
  }
}

void writeSample(uint32_t now) {
  const uint32_t seconds = elapsedMs / 1000;
  if (now - batteryAt >= 60000) {
    mv = batteryVoltage();
    batteryAt = now;
  }
  Record record{};
  record.stamp = unixOffset ? uint32_t(unixOffset + seconds) : kRelative | seconds;
  record.bpm = measurePulse();
  record.motion = motionSamples ? min(65534u, motionSum / motionSamples) : UINT16_MAX;
  record.battery = batteryPercent(mv);
  record.mv = mv;
  const uint32_t oldStream = logbook.stream();
  logbook.append(record, ramStream);
  if (oldStream != logbook.stream()) {
    bootFirst = 1;
    transferConn = BLE_CONN_HANDLE_INVALID;
  }
  livePending = logbook.last();
  motionSamples = 0;
  motionSum = 0;
  if (!imuReady) imuReady = startImu();
}

void transmit(uint16_t handle, uint32_t now) {
  if (handle == BLE_CONN_HANDLE_INVALID || !packets.notifyEnabled(handle)) return;
  if (livePending) {
    Record live;
    if (!logbook.read(livePending, live)) livePending = 0;
    else if (notify(handle, kLive, livePending, timestamp(live.stamp, livePending), live)) livePending = 0;
  }

  if (transferConn != handle || transferStream != logbook.stream() || now - txAt < 12) return;
  txAt = now;
  if (transferNext > transferLast) {
    if (notify(handle, kEnd, transferLast, transferFirst, Record{})) transferConn = BLE_CONN_HANDLE_INVALID;
    return;
  }
  Record record;
  if (!logbook.read(transferNext, record)) {
    // Finish the interrupted range so that the app notices the missing sequence and retries.
    transferNext = transferLast + 1;
    return;
  }
  if (notify(handle, kRecord, transferNext, timestamp(record.stamp, transferNext), record)) ++transferNext;
}

void disconnectCallback(uint16_t, uint8_t) {
  const Command reset{0, 0, BLE_CONN_HANDLE_INVALID, 3};
  xQueueSend(commands, &reset, 0);
}
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_CHARGING_CURRENT, INPUT);  // Board default (low charge current).
  // P0.14 stays low while measuring and charging. The board variant uses the same setting.
  digitalWrite(VBAT_ENABLE, LOW);
  pinMode(VBAT_ENABLE, OUTPUT);
  analogReference(AR_INTERNAL_1_8);
  analogReadResolution(12);
  analogSampleTime(40);  // Allow the 1 MΩ / 510 kΩ battery divider to settle.
  pinMode(PIN_LSM6DS3TR_C_POWER, OUTPUT);
  digitalWrite(PIN_LSM6DS3TR_C_POWER, HIGH);
  delay(20);
  Wire.begin();
  Wire1.begin();
  imuReady = startImu();
  pulseReady = startPulse();
  mv = batteryVoltage();

  commands = xQueueCreate(12, sizeof(Command));
  Bluefruit.begin(1, 0);
  Bluefruit.autoConnLed(false);
  Bluefruit.setName("NEVERREST");
  Bluefruit.Periph.setConnIntervalMS(15, 30);
  Bluefruit.Periph.setDisconnectCallback(disconnectCallback);
  logbook.begin(randomStream());
  ramStream = randomStream();
  if (ramStream == logbook.stream()) ramStream ^= 0x80000000u;
  Serial.println(logbook.persistent() ? "NEVERREST QSPI" : "NEVERREST RAM fallback");

  service.begin();
  packets.setProperties(CHR_PROPS_NOTIFY);
  packets.setPermission(SECMODE_ENC_NO_MITM, SECMODE_NO_ACCESS);
  packets.setFixedLen(20);
  packets.begin();
  control.setProperties(CHR_PROPS_WRITE);
  control.setPermission(SECMODE_NO_ACCESS, SECMODE_ENC_NO_MITM);
  control.setFixedLen(10);
  control.setWriteCallback(receive);
  control.begin();

  Bluefruit.Advertising.addFlags(BLE_GAP_ADV_FLAGS_LE_ONLY_GENERAL_DISC_MODE);
  Bluefruit.Advertising.addService(service);
  Bluefruit.ScanResponse.addName();
  Bluefruit.Advertising.restartOnDisconnect(true);
  Bluefruit.Advertising.setInterval(160, 800);
  Bluefruit.Advertising.setFastTimeout(20);
  Bluefruit.Advertising.start(0);

  bootFirst = logbook.last() + 1;
  sampleAt = imuAt = batteryAt = lastMs = millis();
}

void loop() {
  const uint32_t now = millis();
  elapsedMs += uint32_t(now - lastMs);
  lastMs = now;
  uint16_t handle = Bluefruit.connHandle();
  BLEConnection* connection = Bluefruit.Connection(handle);
  if (!connection || !connection->secured()) handle = BLE_CONN_HANDLE_INVALID;
  if (handle == BLE_CONN_HANDLE_INVALID) transferConn = BLE_CONN_HANDLE_INVALID;
  applyCommands(handle);
  if (now - imuAt >= kImuMs) {
    imuAt = now;
    measureMotion();
  }
  if (now - sampleAt >= kSampleMs) {
    sampleAt = now;
    writeSample(now);
  }
  transmit(handle, now);
  delay(3);
}
