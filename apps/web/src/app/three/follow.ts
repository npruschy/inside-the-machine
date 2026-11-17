// Where the data packet that is travelling along a wire is right now, so the camera can follow it to its destination.
// Written by the packet every frame it is visible; read by the camera rig.
export const packetFollow = { x: 0, z: 0, at: -1 };

/** A packet reported itself less than a few frames ago. */
export const packetVisible = (): boolean => performance.now() - packetFollow.at < 90;
