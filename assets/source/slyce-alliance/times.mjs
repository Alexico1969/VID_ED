/** When things happen in each intro clip (seconds); shared by the picture and the sound. */
export const TIMES = {
  intro: {
    dur: 9,
    warp: 0.15, // the tunnel starts…
    drop: 1.9, // …and the ship drops out of it
    slice: 2.7, // a blade of light cuts the picture
    lock: 3.6, // the halves of the S meet
    text0: 4.3, // the name lights up, letter by letter
    text1: 5.5,
    sub: 'PRESENTS',
    sub0: 6.2,
    fade: 0,
  },
  mini: {
    dur: 6.1,
    warp: 0.05,
    drop: 0.95,
    slice: 1.4,
    lock: 2.1,
    text0: 2.6,
    text1: 3.4,
    sub: '',
    sub0: 0,
    fade: 0.7, // to black at the end
  },
};
