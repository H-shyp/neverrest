#include "Log.h"

namespace {
uint32_t hash(const void* data, size_t count) {
  const byte* bytes = static_cast<const byte*>(data);
  uint32_t value = 2166136261u;
  for (size_t i = 0; i < count; ++i) value = (value ^ bytes[i]) * 16777619u;
  return value == UINT32_MAX ? 0 : value;
}

template <typename T>
bool readObject(Adafruit_SPIFlashBase& flash, uint32_t address, T& object) {
  return flash.readBuffer(address, reinterpret_cast<uint8_t*>(&object), sizeof(T)) == sizeof(T);
}

template <typename T>
bool writeObject(Adafruit_SPIFlashBase& flash, uint32_t address, const T& object) {
  return flash.writeBuffer(address, reinterpret_cast<const uint8_t*>(&object), sizeof(T)) == sizeof(T);
}

template <typename T>
bool valid(const T& object) {
  return object.checksum == hash(&object, sizeof(T) - sizeof(object.checksum));
}
}

void Log::startRam(uint32_t stream) {
  stream_ = stream;
  last_ = 0;
  persistent_ = false;
}

bool Log::erased(uint32_t address, uint32_t size) {
  alignas(4) uint8_t buffer[256];
  while (size) {
    const uint32_t count = min(static_cast<uint32_t>(sizeof(buffer)), size);
    if (flash_.readBuffer(address, buffer, count) != count) return false;
    for (uint32_t i = 0; i < count; ++i) if (buffer[i] != 0xff) return false;
    size -= count;
    address += count;
  }
  return true;
}

bool Log::begin(uint32_t newStream) {
  startRam(newStream);
  if (!flash_.begin() || flash_.size() < kSectors * kSectorSize) return false;
  start_ = flash_.size() - kSectors * kSectorSize;
  uint32_t ownedStream = 0;
  uint32_t highestStart = 0;
  for (uint16_t i = 0; i < kSectors; ++i) {
    Header header;
    if (!readObject(flash_, address(i), header)) return false;
    if (header.magic != kMagic || !header.stream || !header.first || !valid(header)) continue;
    if (ownedStream && ownedStream != header.stream) return false;
    ownedStream = header.stream;
    sectors_[i].first = header.first;
    if (header.first > highestStart) {
      tail_ = i;
      highestStart = header.first;
    }
  }

  if (tail_ < 0) {
    // Refuse to claim an existing QSPI filesystem, including its free space.
    if (!erased(0, flash_.size())) return false;
    persistent_ = true;
    return true;
  }

  uint32_t lastValid = 0;
  for (uint16_t i = 0; i < kSectors; ++i) {
    if (!sectors_[i].first) continue;
    for (uint16_t j = 0; j < kSlots; ++j) {
      Record record;
      if (!readObject(flash_, slot(i, j), record)) return false;
      if (!valid(record)) break;
      ++sectors_[i].count;
    }
    const uint32_t last = sectors_[i].first - 1 + sectors_[i].count;
    if (last > lastValid || (last == lastValid && sectors_[i].first > sectors_[tail_].first)) {
      lastValid = last;
      tail_ = i;
    }
  }

  const Sector& tail = sectors_[tail_];
  last_ = tail.first - 1 + tail.count;
  stream_ = ownedStream;
  persistent_ = true;
  canAppend_ = tail.count < kSlots && erased(slot(tail_, tail.count), sizeof(Record));
  return true;
}

bool Log::nextSector() {
  const uint16_t next = (tail_ + 1) % kSectors;
  const uint32_t base = address(next);
  Header header = {kMagic, stream_, last_ + 1, 0};
  header.checksum = hash(&header, sizeof(header) - sizeof(header.checksum));

  if (sectors_[next].first) {
    if (!flash_.eraseSector(base / kSectorSize)) return false;
  } else if (!erased(base, kSectorSize)) {
    // Recover only an interrupted write of our own next header.
    Header partial;
    if (!readObject(flash_, base, partial) ||
        (partial.magic & header.magic) != header.magic ||
        (partial.stream & header.stream) != header.stream ||
        (partial.first & header.first) != header.first ||
        (partial.checksum & header.checksum) != header.checksum ||
        !erased(base + sizeof(Header), kSectorSize - sizeof(Header))) return false;
    if (!flash_.eraseSector(base / kSectorSize)) return false;
  }

  if (!writeObject(flash_, base, header)) return false;
  Header written;
  if (!readObject(flash_, base, written) || !valid(written) || written.first != header.first) return false;
  tail_ = next;
  sectors_[next] = {header.first, 0};
  canAppend_ = true;
  return true;
}

bool Log::write(const Record& record) {
  if (!canAppend_ && !nextSector()) return false;
  Sector& sector = sectors_[tail_];
  const uint32_t target = slot(tail_, sector.count);
  if (!writeObject(flash_, target, record)) return false;
  Record written;
  if (!readObject(flash_, target, written) || !valid(written) || written.checksum != record.checksum) return false;
  ++sector.count;
  canAppend_ = sector.count < kSlots;
  return true;
}

void Log::append(Record record, uint32_t newStreamOnError) {
  record.checksum = hash(&record, sizeof(record) - sizeof(record.checksum));
  if (persistent_ && !write(record)) startRam(newStreamOnError);
  ++last_;
  if (!persistent_) ram_[(last_ - 1) % kRamSlots] = record;
}

uint32_t Log::first() const {
  if (!persistent_) return last_ > kRamSlots ? last_ - kRamSlots + 1 : 1;
  uint32_t oldest = last_ + 1;
  for (const Sector& sector : sectors_) if (sector.count && sector.first < oldest) oldest = sector.first;
  return oldest;
}

bool Log::read(uint32_t sequence, Record& record) {
  if (sequence == 0 || sequence > last_) return false;
  if (!persistent_) {
    if (sequence < first()) return false;
    record = ram_[(sequence - 1) % kRamSlots];
    return true;
  }
  for (uint16_t i = 0; i < kSectors; ++i) {
    const Sector& sector = sectors_[i];
    if (sector.count && sequence >= sector.first && sequence < sector.first + sector.count) {
      return readObject(flash_, slot(i, sequence - sector.first), record) && valid(record);
    }
  }
  return false;
}
