document.addEventListener('DOMContentLoaded', function() {
    const toggleButton = document.getElementById('toggleButton');
    const currentTaskInput = document.getElementById('currentTask');
    const allowedSiteText = document.getElementById('allowedSite');
    
    // Timer elements
    const timerHours = document.getElementById('timerHours');
    const timerMinutes = document.getElementById('timerMinutes');
    const timerSeconds = document.getElementById('timerSeconds');
    const timerDisplay = document.getElementById('timerDisplay');
    
    let timerUpdateInterval;

    // Load current state
    loadCurrentState();

    // Event listeners
    toggleButton.addEventListener('click', toggleFocusMode);
    currentTaskInput.addEventListener('input', saveCurrentTask);
    
    // Timer event listeners
    timerHours.addEventListener('input', updateTimer);
    timerMinutes.addEventListener('input', updateTimer);
    timerSeconds.addEventListener('input', updateTimer);

    async function loadCurrentState() {
        try {
            const data = await chrome.storage.local.get(['isActive', 'currentTask', 'allowedSite', 'timerEndTime', 'timerDuration']);
            
            if (data.isActive) {
                toggleButton.textContent = 'Stop Focus Mode';
                toggleButton.classList.add('active');
                
                // Start timer display update if timer is active
                if (data.timerEndTime) {
                    startTimerDisplay();
                }
            }
            
            if (data.currentTask) {
                currentTaskInput.value = data.currentTask;
            }
            
            // Load timer values if they exist
            if (data.timerDuration) {
                const hours = Math.floor(data.timerDuration / 3600);
                const minutes = Math.floor((data.timerDuration % 3600) / 60);
                const seconds = data.timerDuration % 60;
                
                timerHours.value = hours > 0 ? hours : '';
                timerMinutes.value = minutes > 0 ? minutes : '';
                timerSeconds.value = seconds > 0 ? seconds : '';
            }
            
            updateTimerDisplay();
            updateAllowedSiteDisplay();
        } catch (error) {
            console.error('Error loading state:', error);
        }
    }

    async function toggleFocusMode() {
        try {
            const data = await chrome.storage.local.get(['isActive']);
            const newState = !data.isActive;
            
            if (newState) {
                // Auto-set current site as allowed when starting focus mode
                const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
                let currentSite = '';
                if (tabs[0] && tabs[0].url) {
                    try {
                        const url = new URL(tabs[0].url);
                        currentSite = url.hostname;
                    } catch (error) {
                        console.error('Error parsing current URL:', error);
                    }
                }
                
                // Calculate timer end time if timer is set
                let timerEndTime = null;
                const timerDurationSeconds = getTimerDurationInSeconds();
                if (timerDurationSeconds > 0) {
                    timerEndTime = Date.now() + (timerDurationSeconds * 1000);
                }
                
                await chrome.storage.local.set({ 
                    isActive: newState, 
                    allowedSite: currentSite,
                    timerEndTime: timerEndTime,
                    timerDuration: timerDurationSeconds
                });
                
                toggleButton.textContent = 'Stop Focus Mode';
                toggleButton.classList.add('active');
                
                // Start timer display if timer is set
                if (timerEndTime) {
                    startTimerDisplay();
                }
                
                // Update allowed site display
                updateAllowedSiteDisplay();
                
                // Send message to content scripts and background
                const allTabs = await chrome.tabs.query({});
                allTabs.forEach(tab => {
                    chrome.tabs.sendMessage(tab.id, { 
                        action: 'updateState',
                        isActive: newState,
                        allowedSite: currentSite,
                        currentTask: currentTaskInput.value,
                        timerEndTime: timerEndTime
                    }).catch(() => {
                        // Ignore errors for tabs that can't receive messages
                    });
                });
                
                // Notify background script to start timer
                chrome.runtime.sendMessage({ action: 'startTimer', timerEndTime });
            } else {
                await chrome.storage.local.set({ 
                    isActive: newState, 
                    timerEndTime: null,
                    timerDuration: null
                });
                
                toggleButton.textContent = 'Start Focus Mode';
                toggleButton.classList.remove('active');
                
                // Stop timer display
                stopTimerDisplay();
                
                // Update allowed site display
                updateAllowedSiteDisplay();
                
                // Send message to content scripts and background
                const tabs = await chrome.tabs.query({});
                const currentData = await chrome.storage.local.get(['allowedSite']);
                tabs.forEach(tab => {
                    chrome.tabs.sendMessage(tab.id, { 
                        action: 'updateState',
                        isActive: newState,
                        allowedSite: currentData.allowedSite || '',
                        currentTask: currentTaskInput.value,
                        timerEndTime: null
                    }).catch(() => {
                        // Ignore errors for tabs that can't receive messages
                    });
                });
                
                // Notify background script to stop timer
                chrome.runtime.sendMessage({ action: 'stopTimer' });
            }
        } catch (error) {
            console.error('Error toggling focus mode:', error);
        }
    }

    async function updateAllowedSiteDisplay() {
        try {
            const data = await chrome.storage.local.get(['allowedSite', 'isActive']);
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            
            if (data.isActive && data.allowedSite) {
                allowedSiteText.textContent = data.allowedSite;
            } else if (tabs[0] && tabs[0].url && !tabs[0].url.startsWith('chrome://') && !tabs[0].url.startsWith('chrome-extension://')) {
                try {
                    const url = new URL(tabs[0].url);
                    allowedSiteText.textContent = url.hostname;
                } catch (error) {
                    allowedSiteText.textContent = 'Invalid URL';
                }
            } else {
                allowedSiteText.textContent = 'Navigate to your work site first';
            }
        } catch (error) {
            console.error('Error updating allowed site display:', error);
            allowedSiteText.textContent = 'Error loading site info';
        }
    }

    async function saveCurrentTask() {
        try {
            await chrome.storage.local.set({ currentTask: currentTaskInput.value });
            
            // Notify content scripts about task update
            const tabs = await chrome.tabs.query({});
            const currentData = await chrome.storage.local.get(['isActive', 'allowedSite', 'timerEndTime']);
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, { 
                    action: 'updateState',
                    isActive: currentData.isActive,
                    allowedSite: currentData.allowedSite,
                    currentTask: currentTaskInput.value,
                    timerEndTime: currentData.timerEndTime
                }).catch(() => {
                    // Ignore errors for tabs that can't receive messages
                });
            });
        } catch (error) {
            console.error('Error saving current task:', error);
        }
    }
    
    // Timer functions
    function updateTimer() {
        updateTimerDisplay();
        saveTimerDuration();
    }
    
    function getTimerDurationInSeconds() {
        const hours = parseInt(timerHours.value) || 0;
        const minutes = parseInt(timerMinutes.value) || 0;
        const seconds = parseInt(timerSeconds.value) || 0;
        return (hours * 3600) + (minutes * 60) + seconds;
    }
    
    function updateTimerDisplay() {
        const totalSeconds = getTimerDurationInSeconds();
        if (totalSeconds === 0) {
            timerDisplay.textContent = 'No timer set';
            timerDisplay.classList.remove('active');
        } else {
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            timerDisplay.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            timerDisplay.classList.remove('active');
        }
    }
    
    async function saveTimerDuration() {
        try {
            const duration = getTimerDurationInSeconds();
            await chrome.storage.local.set({ timerDuration: duration });
        } catch (error) {
            console.error('Error saving timer duration:', error);
        }
    }
    
    function startTimerDisplay() {
        stopTimerDisplay(); // Clear any existing interval
        timerUpdateInterval = setInterval(updateActiveTimer, 1000);
        updateActiveTimer(); // Update immediately
    }
    
    function stopTimerDisplay() {
        if (timerUpdateInterval) {
            clearInterval(timerUpdateInterval);
            timerUpdateInterval = null;
        }
        timerDisplay.classList.remove('active');
    }
    
    async function updateActiveTimer() {
        try {
            const data = await chrome.storage.local.get(['timerEndTime', 'isActive']);
            
            if (!data.isActive || !data.timerEndTime) {
                stopTimerDisplay();
                return;
            }
            
            const now = Date.now();
            const remainingTime = Math.max(0, data.timerEndTime - now);
            
            if (remainingTime <= 0) {
                timerDisplay.textContent = '00:00:00';
                timerDisplay.classList.add('active');
                stopTimerDisplay();
                return;
            }
            
            const totalSeconds = Math.floor(remainingTime / 1000);
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            
            timerDisplay.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            timerDisplay.classList.add('active');
            
        } catch (error) {
            console.error('Error updating active timer:', error);
        }
    }
    
    // Update allowed site display when popup opens or tab changes
    chrome.tabs.onActivated?.addListener?.(updateAllowedSiteDisplay);
    chrome.tabs.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
        if (changeInfo.status === 'complete') {
            updateAllowedSiteDisplay();
        }
    });
});
