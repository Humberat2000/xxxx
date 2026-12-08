import React from 'react';

interface CollapsibleBodyProps {
  open: boolean;
  className?: string;
  children: React.ReactNode;
}

export const CollapsibleBody: React.FC<CollapsibleBodyProps> = ({
  open,
  className = '',
  children,
}) => {
  return (
    <div
      className="ui-collapse-grid"
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open}
    >
      <div className="ui-collapse-inner">
        <div className={`ui-collapse-content ${className}`}>{children}</div>
      </div>
    </div>
  );
};
