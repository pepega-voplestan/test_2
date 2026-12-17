import React from "react";

/** A URL field (Steam profile, game page) as a link opening in a new tab. */
const ExternalLink = ({ property, record }) => {
  const url = record.params[property.path];
  if (!url) return <span>—</span>;
  return (
    // stopPropagation: a click on a list row opens the record; a click on the link should only open the link.
    <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
      {url.replace(/^https:\/\//, "")}
    </a>
  );
};

export default ExternalLink;
