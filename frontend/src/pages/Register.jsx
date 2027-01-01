import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';

export default function Register() {
  const [form, setForm] = useState({ username: '', email: '', password: '', confirmPassword: '', website: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const data = await api.post('/auth/register', form);
      setSuccess(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-bold text-center mb-8">Create an account</h1>
        {success ? (
          <div className="bg-base-900 border border-base-700 rounded-xl p-6 text-center space-y-4">
            <p className="text-sm text-gray-200">{success}</p>
            <Link to="/login" className="inline-block text-accent-500 hover:underline text-sm">Back to sign in</Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4 bg-base-900 p-6 rounded-xl border border-base-700">
            <input
              type="text"
              name="website"
              value={form.website}
              onChange={update('website')}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="absolute w-px h-px opacity-0 overflow-hidden -z-10"
            />
            <div>
              <label className="block text-sm text-gray-400 mb-1">Username</label>
              <input
                className="w-full rounded-lg bg-base-800 border border-base-600 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500"
                value={form.username}
                onChange={update('username')}
                required
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1">Email</label>
              <input
                type="email"
                className="w-full rounded-lg bg-base-800 border border-base-600 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500"
                value={form.email}
                onChange={update('email')}
                required
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1">Password</label>
              <input
                type="password"
                className="w-full rounded-lg bg-base-800 border border-base-600 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500"
                value={form.password}
                onChange={update('password')}
                autoComplete="new-password"
                required
              />
            </div>
            <div>
              <label className="block text-sm text-gray-400 mb-1">Confirm password</label>
              <input
                type="password"
                className="w-full rounded-lg bg-base-800 border border-base-600 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500"
                value={form.confirmPassword}
                onChange={update('confirmPassword')}
                autoComplete="new-password"
                required
              />
            </div>
            {error && <p className="text-sm text-red-400">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-accent-600 hover:bg-accent-500 transition-colors rounded-lg py-2 text-sm font-medium disabled:opacity-50"
            >
              {loading ? 'Sending…' : "Sign up"}
            </button>
          </form>
        )}
        <p className="text-center text-sm text-gray-400 mt-4">
          Already have an account? <Link to="/login" className="text-accent-500 hover:underline">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
