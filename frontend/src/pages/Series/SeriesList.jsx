import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import PosterCard from '../../components/PosterCard.jsx';
import { PosterGridSkeleton } from '../../components/Skeleton.jsx';

export default function SeriesList() {
  const [shows, setShows] = useState(null);
  const [filter, setFilter] = useState('in_progress');
  const [type, setType] = useState('all');
  const [sort, setSort] = useState('recent');

  useEffect(() => {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (type !== 'all') params.set('type', type);
    params.set('sort', sort);
    setShows(null);
    api.get(`/shows?${params}`).then(setShows).catch(() => setShows([]));
  }, [filter, type, sort]);

  const markComplete = async (show) => {
    if (show.status === 'completed') return;
    setShows((prev) => prev.map((s) => (s.show_id === show.show_id ? { ...s, status: 'completed' } : s)));
    await api.post(`/shows/${show.show_id}/mark-complete`);
  };

  const removeShow = async (show) => {
    if (!confirm('Remove this series from your list? Your progress will be lost.')) return;
    setShows((prev) => prev.filter((s) => s.show_id !== show.show_id));
    await api.delete(`/shows/${show.show_id}`);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Series & Anime</h1>

      <div className="flex flex-wrap gap-2">
        <Tabs value={filter} onChange={setFilter} options={[
          ['in_progress', 'In progress'], ['completed', 'Completed'],
        ]} />
        <Tabs value={type} onChange={setType} options={[
          ['all', 'All'], ['serie', 'Series'], ['anime', 'Anime'],
        ]} />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="bg-base-800 border border-base-600 rounded-lg text-xs px-2 py-1.5 text-gray-300"
        >
          <option value="recent">Last activity</option>
          <option value="alpha">Alphabetical</option>
          <option value="progress">Progress</option>
        </select>
      </div>

      {shows === null ? (
        <PosterGridSkeleton />
      ) : shows.length === 0 ? (
        <p className="text-gray-400 text-sm">No series yet. Head to the Explore tab!</p>
      ) : (
        <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {shows.map((s) => (
            <PosterCard
              key={s.show_id}
              to={`/series/${s.show_id}`}
              title={s.title}
              poster={s.poster}
              progressPercent={s.progress.percent}
              subtitle={`${s.progress.watched}/${s.progress.total} episodes`}
              badge={s.type === 'anime' ? 'Anime' : undefined}
              watched={s.status === 'completed'}
              onToggleWatched={() => markComplete(s)}
              onRemove={() => removeShow(s)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Tabs({ value, onChange, options }) {
  return (
    <div className="flex bg-base-800 rounded-lg p-0.5 border border-base-700">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            value === v ? 'bg-accent-600 text-white' : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
