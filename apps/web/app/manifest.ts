import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/calendar',
    name: 'Athlete Panel',
    short_name: 'Athlete Panel',
    start_url: '/calendar',
    scope: '/',
    display: 'standalone',
    background_color: '#111315',
    theme_color: '#111315',
    icons: [192, 512].map((size) => ({
      src: `/icons/athlete-panel-${size}.png`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose: 'any',
    })),
  };
}
