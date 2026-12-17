import React from 'react';

/** Draft, hidden and unknown events all look the same, so a 404 leaks nothing (R12). */
const EventNotFound: React.FC = () => (
  <div className="bg-th-feed rounded-xl p-8 text-center">
    <div className="text-th-text text-lg font-semibold mb-2">Не найдено</div>
    <div className="text-th-text-4 text-sm mb-4">Такой страницы нет или она больше недоступна.</div>
    <a href="/" className="inline-block px-4 py-2 text-sm font-medium text-th-text bg-th-ring/10 hover:bg-th-ring/20 rounded-lg transition-colors">
      На главную
    </a>
  </div>
);

export default EventNotFound;
