import { getCollection } from 'astro:content';

export const getPosts = async () =>
  (await getCollection('posts')).sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());

export const getAdrs = async () =>
  (await getCollection('adrs')).sort((a, b) => b.data.number - a.data.number);

export const formatDate = (date: Date) =>
  date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export const readingTime = (markdown = '') =>
  `${Math.max(1, Math.round(markdown.split(/\s+/).length / 220))} min read`;
