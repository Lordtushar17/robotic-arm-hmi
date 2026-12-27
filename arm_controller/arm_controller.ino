// Generic servo controller (Uno + PCA9685). No wiring or motor types are
// hard-coded: the Pi says what to do on which channel (0..15).
//
// Commands (9600 baud), reply is "Done: <command>"
//   A <ch> <angle 0..180>     180 servo: smooth move
//   J <ch> <speed -100..100>  360 servo: one short smooth jog
//   O <ch> 0                  switch one channel off (servo goes limp)
//   X 0 0                     halt all motion now

#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();

const uint8_t COUNT = 16;
const float MAX_SPEED = 60;        // deg/s
const float ACCEL = 120;           // deg/s^2
const int MIN_US = 600, MAX_US = 2400, STOP_US = 1500;
const unsigned long STEP_MS = 20;
const unsigned long JOG_MS = 300;
const int RAMP = 3;

enum Mode : uint8_t { IDLE, ANGLE, SPIN };
Mode mode[COUNT];
bool known[COUNT];                 // has this channel had an angle yet?
float pos[COUNT], vel[COUNT], target[COUNT];
int speedNow[COUNT], speedWanted[COUNT];
unsigned long stopAt[COUNT];
unsigned long lastStep = 0;

void off(uint8_t ch) { pwm.setPWM(ch, 0, 4096); }

void writeAngle(uint8_t ch) {
  pwm.writeMicroseconds(ch, MIN_US + (MAX_US - MIN_US) * (pos[ch] / 180.0));
}

void updateAngle(uint8_t ch) {
  if (pos[ch] == target[ch] && vel[ch] == 0) return;

  const float dt = STEP_MS / 1000.0;
  const float dv = ACCEL * dt;
  float dist = target[ch] - pos[ch];

  if (fabs(dist) <= dv * dt && fabs(vel[ch]) <= 2 * dv) {
    pos[ch] = target[ch];
    vel[ch] = 0;
  } else {
    float brake = sqrt(dv * dv / 4 + 2 * ACCEL * fabs(dist)) - dv / 2;
    float wanted = min(MAX_SPEED, min(brake, (float)(fabs(dist) / dt)));
    if (dist < 0) wanted = -wanted;
    vel[ch] += constrain(wanted - vel[ch], -dv, dv);
    pos[ch] = constrain(pos[ch] + vel[ch] * dt, 0, 180);
  }
  writeAngle(ch);
}

void updateSpin(uint8_t ch) {
  if ((long)(millis() - stopAt[ch]) >= 0) speedWanted[ch] = 0;
  speedNow[ch] += constrain(speedWanted[ch] - speedNow[ch], -RAMP, RAMP);
  if (speedNow[ch] == 0 && speedWanted[ch] == 0) {
    off(ch);
    mode[ch] = IDLE;
  } else {
    pwm.writeMicroseconds(ch, STOP_US + speedNow[ch] * 4);
  }
}

void haltAll() {
  for (uint8_t ch = 0; ch < COUNT; ch++) {
    if (mode[ch] == ANGLE) { target[ch] = pos[ch]; vel[ch] = 0; }
    if (mode[ch] == SPIN) { speedNow[ch] = speedWanted[ch] = 0; off(ch); mode[ch] = IDLE; }
  }
}

void handleSerial() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0) return;

  char cmd;
  int ch, val;
  if (sscanf(line.c_str(), "%c %d %d", &cmd, &ch, &val) != 3) {
    Serial.println(F("Type two numbers after the letter, e.g. A 1 90"));
    return;
  }
  if (ch < 0 || ch >= COUNT) {
    Serial.println(F("No servo on that channel"));
    return;
  }

  if (cmd == 'A') {
    target[ch] = constrain(val, 0, 180);
    if (!known[ch]) {              // position unknown: first move is direct
      pos[ch] = target[ch];
      known[ch] = true;
      writeAngle(ch);
    } else if (mode[ch] != ANGLE) {
      writeAngle(ch);
    }
    mode[ch] = ANGLE;
  } else if (cmd == 'J') {
    if (mode[ch] != SPIN) speedNow[ch] = 0;
    mode[ch] = SPIN;
    known[ch] = false;
    speedWanted[ch] = constrain(val, -100, 100);
    stopAt[ch] = millis() + JOG_MS;
  } else if (cmd == 'O') {
    off(ch);
    mode[ch] = IDLE;
    vel[ch] = 0;
  } else if (cmd == 'X') {
    haltAll();
  } else {
    Serial.println(F("Type two numbers after the letter, e.g. A 1 90"));
    return;
  }
  Serial.print(F("Done: "));
  Serial.println(line);
}

void setup() {
  Serial.begin(9600);
  Serial.setTimeout(20);
  pwm.begin();
  pwm.setOscillatorFrequency(27000000);
  pwm.setPWMFreq(50);
  for (uint8_t ch = 0; ch < COUNT; ch++) off(ch);
  lastStep = millis();
}

void loop() {
  handleSerial();
  if (millis() - lastStep >= STEP_MS) {
    lastStep = millis();
    for (uint8_t ch = 0; ch < COUNT; ch++) {
      if (mode[ch] == ANGLE) updateAngle(ch);
      else if (mode[ch] == SPIN) updateSpin(ch);
    }
  }
}