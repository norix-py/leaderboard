import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock, CheckCircle2, AlertCircle, RefreshCw, Calendar, SlidersHorizontal, BarChart3, Timer } from 'lucide-react';

// ==========================================
// CONFIGURATION: Paste your full Google Sheet URL here
// ==========================================
const SHEET_URL = 'https://docs.google.com/spreadsheets/d/16AV9o8ITGevkqYAO30wsl_u4iCNW2iDw2l0LxFneAIk/edit?gid=895692876#gid=895692876';

// Explicitly ordered tracking source targets
const SUB_SHEETS = ['task ideas', 'Ready for review', 'Approved'];

// Extract the Sheet ID dynamically from the provided URL
const extractSheetId = (url) => {
  const matches = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return matches ? matches[1] : '16AV9o8ITGevkqYAO30wsl_u4iCNW2iDw2l0LxFneAIk';
};

const SHEET_ID = extractSheetId(SHEET_URL);

// Helper to get Pakistan Time normalized date objects
const getPKTDate = (dateInput = new Date()) => {
  const date = new Date(dateInput);
  const pktString = date.toLocaleString('en-US', { timeZone: 'Asia/Karachi' });
  return new Date(pktString);
};

// Helper to calculate default Monday 00:00:00 to Sunday 23:59:59 PKT for current week
const getDefaultWeekBounds = () => {
  const now = getPKTDate();
  const currentDay = now.getDay(); 
  const distanceToMonday = currentDay === 0 ? -6 : 1 - currentDay; 
  
  const monday = new Date(now);
  monday.setDate(now.getDate() + distanceToMonday);
  monday.setHours(0, 0, 0, 0);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);

  return {
    start: monday.toISOString().slice(0, 16), 
    end: sunday.toISOString().slice(0, 16)
  };
};

export default function App() {
  const defaultBounds = useMemo(() => getDefaultWeekBounds(), []);
  const [startDate, setStartDate] = useState(defaultBounds.start);
  const [endDate, setEndDate] = useState(defaultBounds.end);
  const [leaderboardData, setLeaderboardData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastRefreshed, setLastRefreshed] = useState(null);
  const [error, setError] = useState(null);

  // Live Timer States (60 second sync frequency loops)
  const [secondsSinceRefresh, setSecondsSinceRefresh] = useState(0);
  const [countdownToRefresh, setCountdownToRefresh] = useState(60);

  // Global counts irrespective of filters
  const [globalStats, setGlobalStats] = useState({
    totalTasks: 0,
    inProgress: 0,
    readyForReview: 0,
    approved: 0
  });

  // Robustly parses text strings like "22/05/2026" into timestamps
  const parseSubmissionDate = (dateStr) => {
    if (!dateStr) return null;
    
    if (dateStr.includes('Date')) {
      const match = dateStr.match(/\(([^)]+)\)/);
      if (match) {
        const parts = match[1].split(',');
        return new Date(parts[0], parts[1], parts[2] || 1, 12, 0, 0);
      }
    }

    const parts = dateStr.trim().split('/');
    if (parts.length !== 3) return null;
    
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1; 
    const year = parseInt(parts[2], 10);
    
    if (isNaN(day) || isNaN(month) || isNaN(year)) return null;
    return new Date(year, month, day, 12, 0, 0); 
  };

  const fetchSheetData = async () => {
    try {
      setLoading(true);
      setError(null);
      let allRows = [];

      let globalTotal = 0;
      let globalInProgress = 0;
      let globalReadyForReview = 0;
      let globalApproved = 0;

      for (const sheetName of SUB_SHEETS) {
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;
        const response = await fetch(url);
        const text = await response.text();
        
        const jsonStart = text.indexOf('{');
        const jsonEnd = text.lastIndexOf('}') + 1;
        const jsonString = text.slice(jsonStart, jsonEnd);
        const data = JSON.parse(jsonString);

        const rows = data.table.rows;
        if (!rows) continue;

        rows.forEach(row => {
          if (!row.c) return;
          
          const user = (row.c[0]?.f || row.c[0]?.v || '').toString().trim();
          const submissionDateStr = (row.c[2]?.f || row.c[2]?.v || '').toString().trim();
          let status = (row.c[3]?.f || row.c[3]?.v || '').toString().trim().toLowerCase();

          if (status === 'accepted') status = 'approved';

          if (user && user !== 'User' && user.toLowerCase() !== 'null') {
            globalTotal += 1;
            if (status.includes('in progress')) globalInProgress += 1;
            else if (status.includes('ready for review')) globalReadyForReview += 1;
            else if (status.includes('approved')) globalApproved += 1;

            if (submissionDateStr) {
              allRows.push({
                user,
                submissionDate: parseSubmissionDate(submissionDateStr),
                status
              });
            }
          }
        });
      }

      setGlobalStats({
        totalTasks: globalTotal,
        inProgress: globalInProgress,
        readyForReview: globalReadyForReview,
        approved: globalApproved
      });

      processLeaderboard(allRows);
      setLastRefreshed(new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Karachi' }) + ' PKT');
      
      // Reset visible loop timers upon data synchronization completion
      setSecondsSinceRefresh(0);
      setCountdownToRefresh(60);
      setLoading(false);
    } catch (err) {
      console.error("Error fetching data: ", err);
      setError("Failed to sync sheet metrics. Check that your Google Sheet has 'Anyone with the link can view' visibility turned on.");
      setLoading(false);
    }
  };

  const processLeaderboard = (rows) => {
    const startBoundary = new Date(startDate);
    const endBoundary = new Date(endDate);

    const filteredRows = rows.filter(row => {
      if (!row.submissionDate) return false;
      return row.submissionDate >= startBoundary && row.submissionDate <= endBoundary;
    });

    const userMap = {};

    filteredRows.forEach(row => {
      if (!userMap[row.user]) {
        userMap[row.user] = {
          name: row.user,
          inProgress: 0,
          readyForReview: 0,
          approved: 0,
          total: 0
        };
      }

      userMap[row.user].total += 1;
      
      if (row.status.includes('in progress')) {
        userMap[row.user].inProgress += 1;
      } else if (row.status.includes('ready for review')) {
        userMap[row.user].readyForReview += 1;
      } else if (row.status.includes('approved')) {
        userMap[row.user].approved += 1;
      }
    });

    const sortedLeaderboard = Object.values(userMap).sort((a, b) => b.total - a.total);
    setLeaderboardData(sortedLeaderboard);
  };

  // Triggers engine dataset parsing when baseline bounds dates adjust
  useEffect(() => {
    fetchSheetData();
  }, [startDate, endDate]);

  // Master clock processing loop (Executes 1-second ticks)
  useEffect(() => {
    const clockInterval = setInterval(() => {
      setSecondsSinceRefresh((prev) => prev + 1);
      setCountdownToRefresh((prev) => {
        if (prev <= 1) {
          fetchSheetData(); // Fire dynamic update execution
          return 60;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(clockInterval);
  }, [startDate, endDate]);

  return (
    <div className="w-full text-left px-4 py-8 box-sizing-border-box">
      
      {/* Header section */}
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-[var(--border)] pb-6 mb-8 gap-4 w-full">
        <div className="text-left">
          <h1 className="!my-0 !text-4xl font-extrabold tracking-tight text-[var(--text-h)]">
            Pluto Leaderboard
          </h1>
          <p className="text-[var(--text)] text-sm mt-1">
            Real-time cross-subsheet metrics engine
          </p>
        </div>
        
        {/* Live Synchronized Clock Readouts Container */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-[var(--code-bg)] px-3 py-1.5 rounded-md border border-[var(--border)]">
            <Timer className="w-3.5 h-3.5 text-amber-500" />
            <span className="text-[var(--text)]">Age:</span>
            <span className="font-mono font-bold text-[var(--text-h)]">{secondsSinceRefresh}s ago</span>
          </div>

          <div className="flex items-center gap-1.5 bg-[var(--code-bg)] px-3 py-1.5 rounded-md border border-[var(--border)]">
            <RefreshCw className={`w-3.5 h-3.5 text-blue-500 ${loading ? 'animate-spin' : ''}`} />
            <span className="text-[var(--text)]">Reloading in:</span>
            <span className="font-mono font-bold text-blue-500">{countdownToRefresh}s</span>
          </div>

          <div className="flex items-center gap-1.5 bg-[var(--code-bg)] px-3 py-1.5 rounded-md border border-[var(--border)]">
            <span className="text-[var(--text)] font-medium">Synced:</span>
            <span className="font-mono font-bold text-[var(--text-h)]">{lastRefreshed || 'Syncing...'}</span>
          </div>
        </div>
      </header>

      {/* Global Totals Indicator Dashboard Card */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8 w-full">
        <div className="bg-[var(--code-bg)] border border-[var(--border)] rounded-xl p-5 shadow-sm text-left">
          <div className="text-xs font-bold text-[var(--text)] uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <BarChart3 className="w-4 h-4 text-[var(--accent)]" /> Total Overall Tasks
          </div>
          <div className="text-3xl font-black text-[var(--text-h)] font-mono">
            {globalStats.totalTasks}
          </div>
        </div>
        <div className="bg-[var(--code-bg)] border border-[var(--border)] rounded-xl p-5 shadow-sm text-left">
          <div className="text-xs font-bold text-[var(--text)] uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <Clock className="w-4 h-4 text-amber-500" /> Overall In Progress
          </div>
          <div className="text-3xl font-black text-amber-500 font-mono">
            {globalStats.inProgress}
          </div>
        </div>
        <div className="bg-[var(--code-bg)] border border-[var(--border)] rounded-xl p-5 shadow-sm text-left">
          <div className="text-xs font-bold text-[var(--text)] uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <AlertCircle className="w-4 h-4 text-blue-500" /> Overall In Review
          </div>
          <div className="text-3xl font-black text-blue-500 font-mono">
            {globalStats.readyForReview}
          </div>
        </div>
        <div className="bg-[var(--code-bg)] border border-[var(--border)] rounded-xl p-5 shadow-sm text-left">
          <div className="text-xs font-bold text-[var(--text)] uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Overall Approved
          </div>
          <div className="text-3xl font-black text-emerald-500 font-mono">
            {globalStats.approved}
          </div>
        </div>
      </div>

      {/* Date controls */}
      <div className="bg-[var(--code-bg)] border border-[var(--border)] rounded-xl p-5 mb-8 w-full shadow-sm">
        <div className="flex items-center gap-2 mb-4 text-sm font-semibold text-[var(--text-h)]">
          <SlidersHorizontal className="w-4 h-4 text-[var(--accent)]" />
          <span>Timeline Bounds Override (Pakistan Standard Time)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5 text-left">
            <label className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
              <Calendar className="w-3 h-3" /> Target Window Start
            </label>
            <input 
              type="datetime-local" 
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full bg-[var(--bg)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-h)] focus:outline-none focus:border-[var(--accent)] transition-colors"
            />
          </div>
          <div className="flex flex-col gap-1.5 text-left">
            <label className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
              <Calendar className="w-3 h-3" /> Target Window End
            </label>
            <input 
              type="datetime-local" 
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full bg-[var(--bg)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-h)] focus:outline-none focus:border-[var(--accent)] transition-colors"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 px-4 py-3 rounded-xl mb-6 text-sm flex items-start gap-2">
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      {/* Leaderboard UI Container */}
      <div className="border border-[var(--border)] rounded-xl overflow-hidden shadow-sm bg-[var(--bg)] w-full">
        <div className="grid grid-cols-12 bg-[var(--code-bg)] px-6 py-4 text-xs font-bold uppercase tracking-wider text-[var(--text)] border-b border-[var(--border)]">
          <div className="col-span-2 sm:col-span-1 text-center">Rank</div>
          <div className="col-span-4 sm:col-span-3 text-left">User</div>
          <div className="col-span-2 text-center flex items-center justify-center gap-1">
            <Clock className="w-3.5 h-3.5 text-amber-500" /> <span className="hidden sm:inline">In Progress</span><span className="sm:hidden">Prog</span>
          </div>
          <div className="col-span-2 text-center flex items-center justify-center gap-1">
            <AlertCircle className="w-3.5 h-3.5 text-blue-500" /> <span className="hidden sm:inline">Review</span><span className="sm:hidden">Rev</span>
          </div>
          <div className="col-span-2 text-center flex items-center justify-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> <span className="hidden sm:inline">Approved</span><span className="sm:hidden">Appr</span>
          </div>
          <div className="col-span-2 text-right">Total</div>
        </div>

        <div className="divide-y divide-[var(--border)] bg-[var(--bg)]">
          {loading && leaderboardData.length === 0 ? (
            <div className="py-12 text-center text-[var(--text)] text-sm flex flex-col items-center justify-center gap-2">
              <RefreshCw className="w-5 h-5 animate-spin text-[var(--accent)]" />
              Parsing shared sheets dataset aggregates...
            </div>
          ) : leaderboardData.length === 0 ? (
            <div className="py-12 text-center text-[var(--text)] text-sm">
              No tasks found for the current date window criteria.
            </div>
          ) : (
            <table className="w-full border-collapse">
              <tbody className="w-full block divide-y divide-[var(--border)]">
                <AnimatePresence>
                  {leaderboardData.map((user, index) => {
                    const isTopThree = index < 3;
                    const rankStyles = [
                      'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
                      'bg-slate-400/10 text-slate-600 dark:text-slate-300 border-slate-400/30',
                      'bg-orange-700/10 text-orange-700 dark:text-orange-400 border-orange-700/30'
                    ];

                    return (
                      <motion.tr
                        key={user.name}
                        layout
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ type: "spring", stiffness: 350, damping: 35 }}
                        className="grid grid-cols-12 items-center px-6 py-4 hover:bg-[var(--code-bg)]/30 transition-colors w-full"
                      >
                        <td className="col-span-2 sm:col-span-1 flex justify-center">
                          <span className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs border ${
                            isTopThree ? rankStyles[index] : 'bg-[var(--code-bg)] text-[var(--text)] border-[var(--border)]'
                          }`}>
                            {index + 1}
                          </span>
                        </td>

                        <td className="col-span-4 sm:col-span-3 text-left font-bold text-[var(--text-h)] truncate pr-2">
                          {user.name}
                        </td>

                        <td className="col-span-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-md text-sm font-bold ${
                            user.inProgress > 0 ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'text-[var(--text)]/40'
                          }`}>
                            {user.inProgress}
                          </span>
                        </td>

                        <td className="col-span-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-md text-sm font-bold ${
                            user.readyForReview > 0 ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400' : 'text-[var(--text)]/40'
                          }`}>
                            {user.readyForReview}
                          </span>
                        </td>

                        <td className="col-span-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-md text-sm font-bold ${
                            user.approved > 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'text-[var(--text)]/40'
                          }`}>
                            {user.approved}
                          </span>
                        </td>

                        <td className="col-span-2 text-right font-mono font-black text-[var(--text-h)] text-base">
                          {user.total}
                        </td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}