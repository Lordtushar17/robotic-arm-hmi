// Smooth multi-servo controller for the robotic arm (Uno + PCA9685).
// Protocol (9600 baud): "<channel> <value>"  ->  "Done: <channel> <value>"
//   180 servo: value = angle 0..180
//   360 servo: value = speed -100..100 (one short jog, then stops)
// "Done" means the command was accepted; the servo may still be moving.

#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();

// ===== Settings =====
const uint8_t COUNT = 6;   // channels 0..5
// true = 360 servo. Set the first one to false AFTER fitting the new base servo.
const bool IS_360[COUNT] = {true, false, false, false, false, true};
const float MAX_SPEED = 60;        // deg/s
const float ACCEL = 120;           // deg/s^2
const int MIN_US = 600, MAX_US = 2400, STOP_US = 1500;
const unsigned long STEP_MS = 20;
const unsigned long JOG_MS = 300;  // how long one 360 jog lasts
const int RAMP = 3;                // 360 speed change per step
// ====================

float pos[COUNT], vel[COUNT], target[COUNT];
bool started[COUNT];
int speedNow[COUNT], speedWanted[COUNT];
unsigned long stopAt[COUNT];
unsigned long lastStep = 0;

void off(uint8_t ch) { pwm.setPWM(ch, 0, 4096); }

void writeAngle(uint8_t ch) {
  pwm.writeMicroseconds(ch, MIN_US + (MAX_US - MIN_US) * (pos[ch] / 180.0));
}

// Trapezoidal profile for one 180 servo
void updateAngle(uint8_t ch) {
  if (!started[ch] || (pos[ch] == target[ch] && vel[ch] == 0)) return;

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

// Ramp up and down for one 360 servo
void updateSpin(uint8_t ch) {
  if ((long)(millis() - stopAt[ch]) >= 0) speedWanted[ch] = 0;
  if (speedNow[ch] == speedWanted[ch]) {
    if (speedNow[ch] == 0) return;
  } else {
    speedNow[ch] += constrain(speedWanted[ch] - speedNow[ch], -RAMP, RAMP);
  }
  if (speedNow[ch] == 0) off(ch);
  else pwm.writeMicroseconds(ch, STOP_US + speedNow[ch] * 4);
}

void handleSerial() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0) return;

  int ch, val;
  if (sscanf(line.c_str(), "%d %d", &ch, &val) != 2) {
    Serial.println(F("Type two numbers: channel value"));
    return;
  }
  if (ch < 0 || ch >= COUNT) {
    Serial.println(F("No servo on that channel"));
    return;
  }

  if (IS_360[ch]) {
    speedWanted[ch] = constrain(val, -100, 100);
    stopAt[ch] = millis() + JOG_MS;
  } else {
    target[ch] = constrain(val, 0, 180);
    if (!started[ch]) {      // position unknown: first move is direct
      pos[ch] = target[ch];
      started[ch] = true;
      writeAngle(ch);
    }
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
      if (IS_360[ch]) updateSpin(ch);
      else updateAngle(ch);
    }
  }
}