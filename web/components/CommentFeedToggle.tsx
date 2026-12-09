import React from 'react';
import { useCommentFeed } from '../context/CommentFeedContext';

const CommentFeedToggle: React.FC = () => {
  const { panelOpen, togglePanel, hasUnseen } = useCommentFeed();

  return (
    <div className="relative inline-flex items-center justify-center leading-none align-middle">
      <button
        type="button"
        title={panelOpen ? 'Скрыть ленту комментов' : 'Показать ленту комментов'}
        aria-pressed={panelOpen}
        onClick={togglePanel}
        className={`relative p-2 transition-colors ${
          // Hover only where a pointer really hovers: on touch a tap leaves :hover stuck on the button.
          panelOpen || hasUnseen ? 'text-th-text' : '[@media(hover:hover)]:hover:text-th-text'
        }`}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M18 5v8a2 2 0 01-2 2h-5l-5 4v-4H4a2 2 0 01-2-2V5a2 2 0 012-2h12a2 2 0 012 2zM7 8H5v2h2V8zm2 0h2v2H9V8zm6 0h-2v2h2V8z"
          />
        </svg>
      </button>
    </div>
  );
};

export default CommentFeedToggle;
