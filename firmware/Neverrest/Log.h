#pragma once

#include <Arduino.h>
#include <Adafruit_SPIFlash.h>

struct Record {
  uint32_t stamp;
  uint16_t motion;
  uint16_t mv;
  uint8_t bpm;
  uint8_t battery;
  uint16_t reserved;
  uint32_t checksum;
};
static_assert(sizeof(Record) == 16, "Flash layout");

class Log {
 public:
  bool begin(uint32_t newStream);
  uint32_t stream() const { return stream_; }
  uint32_t last() const { return last_; }
  uint32_t first() const;
  bool persistent() const { return persistent_; }
  void append(Record record, uint32_t newStreamOnError);
  bool read(uint32_t sequence, Record& record);

 private:
  struct Header {
    uint32_t magic;
    uint32_t stream;
    uint32_t first;
    uint32_t checksum;
  };
  struct Sector {
    uint32_t first;
    uint16_t count;
  };

  static constexpr uint32_t kMagic = 0x31524e4e;
  static constexpr uint32_t kSectorSize = 4096;
  static constexpr uint16_t kSectors = 128;
  static constexpr uint16_t kSlots = (kSectorSize - sizeof(Header)) / sizeof(Record);
  static constexpr uint16_t kRamSlots = 256;

  Adafruit_FlashTransport_QSPI transport_;
  Adafruit_SPIFlashBase flash_{&transport_};
  uint32_t start_ = 0;
  uint32_t stream_ = 0;
  uint32_t last_ = 0;
  int16_t tail_ = -1;
  bool persistent_ = false;
  bool canAppend_ = false;
  Sector sectors_[kSectors]{};
  Record ram_[kRamSlots]{};

  uint32_t address(uint16_t sector) const { return start_ + sector * kSectorSize; }
  uint32_t slot(uint16_t sector, uint16_t index) const {
    return address(sector) + sizeof(Header) + index * sizeof(Record);
  }
  bool erased(uint32_t address, uint32_t size);
  bool nextSector();
  bool write(const Record& record);
  void startRam(uint32_t stream);
};
