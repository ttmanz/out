import React, { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';

// Renders a feed item's media: a looping video if `video` is set, otherwise the
// photo. Renders nothing if neither.
//
// Instagram-style sizing: the media fills the card's width and takes its own
// shape, kept between 1.91:1 (widest landscape) and 4:5 (tallest portrait) so a
// very tall or very wide file can't take over the feed. The screens' fixed
// `height` is overridden; `style` still supplies width/radius/margins.
const MIN_RATIO = 4 / 5;
const MAX_RATIO = 1.91;
const DEFAULT_RATIO = 4 / 5;
const clampRatio = (r) => (r > 0 ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, r)) : DEFAULT_RATIO);
const sized = (style, ratio) => [style, { height: undefined, width: '100%', aspectRatio: ratio }];

const FeedVideo = ({ uri, style }) => {
  const player = useVideoPlayer(uri, (p) => { p.loop = true; });
  const [ratio, setRatio] = useState(DEFAULT_RATIO);

  useEffect(() => {
    const apply = (track) => {
      const s = track?.size;
      if (s?.width && s?.height) setRatio(clampRatio(s.width / s.height));
    };
    apply(player.videoTrack);
    const sub = player.addListener('videoTrackChange', ({ videoTrack }) => apply(videoTrack));
    return () => sub.remove();
  }, [player]);

  return <VideoView player={player} style={sized(style, ratio)} contentFit="cover" nativeControls />;
};

const FeedPhoto = ({ uri, style }) => {
  const [ratio, setRatio] = useState(DEFAULT_RATIO);

  useEffect(() => {
    let alive = true;
    Image.getSize(uri, (w, h) => { if (alive && w && h) setRatio(clampRatio(w / h)); }, () => {});
    return () => { alive = false; };
  }, [uri]);

  return <Image source={{ uri }} style={sized(style, ratio)} resizeMode="cover" />;
};

const FeedMedia = ({ photo, video, style }) => {
  if (video) return <FeedVideo uri={video} style={style} />;
  if (photo) return <FeedPhoto uri={photo} style={style} />;
  return null;
};

export default FeedMedia;
