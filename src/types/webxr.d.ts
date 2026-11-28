export interface GamepadHapticActuator {
  pulse(value: number, duration: number): Promise<boolean>;
}

export interface XRGamepadLike extends Gamepad {
  readonly hapticActuators?: readonly GamepadHapticActuator[];
}

export interface XRInputSourceLike {
  readonly handedness: 'none' | 'left' | 'right';
  readonly gamepad?: XRGamepadLike | null;
}
