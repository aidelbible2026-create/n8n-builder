import { Component, type ReactNode } from 'react';

/**
 * Last line of defence for a lecture: if any panel throws while rendering, show what happened and a reload button
 * instead of a blank screen. (The backend keeps running; a LIVE run is not lost — its events are stored and can be replayed.)
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('UI error:', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="ui-crash" role="alert">
        <h1>화면 표시 중 오류가 발생했습니다</h1>
        <p>진행 중이던 LIVE 업무는 서버에서 계속 실행되며 기록도 저장됩니다. 아래 버튼으로 화면을 다시 불러오세요.</p>
        <pre>{String(this.state.error.message ?? this.state.error).slice(0, 400)}</pre>
        <button className="primary" onClick={() => window.location.reload()}>화면 다시 불러오기</button>
      </div>
    );
  }
}
