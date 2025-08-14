// Background script for FocusGuard extension

class FocusGuardBackground {
    constructor() {
        this.timerInterval = null;
        this.init();
    }

    init() {
        // Handle extension installation
        chrome.runtime.onInstalled.addListener(this.handleInstallation.bind(this));
        
        // Handle tab updates
        chrome.tabs.onUpdated.addListener(this.handleTabUpdate.bind(this));
        
        // Handle tab activation
        chrome.tabs.onActivated.addListener(this.handleTabActivation.bind(this));
        
        // Handle messages from content scripts and popup
        chrome.runtime.onMessage.addListener(this.handleMessage.bind(this));
        
        // Restore timer state on startup (for when browser is restarted)
        this.restoreTimer();
    }

    async handleInstallation(details) {
        if (details.reason === 'install') {
            // Initialize default settings
            await chrome.storage.local.set({
                isActive: false,
                allowedSite: '',
                currentTask: '',
                timerEndTime: null,
                timerDuration: null,
                firstRun: true
            });
            
            // Open the popup to guide user through setup
            chrome.tabs.create({
                url: chrome.runtime.getURL('popup.html')
            });
        } else if (details.reason === 'startup') {
            // Restore timer if it was running
            await this.restoreTimer();
        }
    }
    
    async restoreTimer() {
        try {
            const data = await chrome.storage.local.get(['isActive', 'timerEndTime']);
            
            if (data.isActive && data.timerEndTime) {
                const now = Date.now();
                if (data.timerEndTime > now) {
                    // Timer is still running, restore it
                    this.startTimer(data.timerEndTime);
                } else {
                    // Timer expired, clean up
                    await chrome.storage.local.set({ timerEndTime: null });
                }
            }
        } catch (error) {
            console.error('Error restoring timer:', error);
        }
    }

    async handleTabUpdate(tabId, changeInfo, tab) {
        // Only process when the page is completely loaded
        if (changeInfo.status !== 'complete' || !tab.url) return;
        
        // Skip chrome:// and extension pages
        if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
            return;
        }
        
        try {
            // Get current settings
            const data = await chrome.storage.local.get(['isActive', 'allowedSite', 'currentTask', 'timerEndTime']);
            
            // Inject content script and send current state
            await chrome.tabs.sendMessage(tabId, {
                action: 'updateState',
                isActive: data.isActive,
                allowedSite: data.allowedSite,
                currentTask: data.currentTask,
                timerEndTime: data.timerEndTime
            });
        } catch (error) {
            // Tab might not be ready for messages, ignore
            console.log('Could not send message to tab:', error.message);
        }
    }

    async handleTabActivation(activeInfo) {
        try {
            const tab = await chrome.tabs.get(activeInfo.tabId);
            
            // Skip special pages
            if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
                return;
            }
            
            // Get current settings and send to the activated tab
            const data = await chrome.storage.local.get(['isActive', 'allowedSite', 'currentTask', 'timerEndTime']);
            
            await chrome.tabs.sendMessage(activeInfo.tabId, {
                action: 'updateState',
                isActive: data.isActive,
                allowedSite: data.allowedSite,
                currentTask: data.currentTask,
                timerEndTime: data.timerEndTime
            });
        } catch (error) {
            // Tab might not be ready for messages, ignore
            console.log('Could not send message to activated tab:', error.message);
        }
    }

    async handleMessage(message, sender, sendResponse) {
        try {
            switch (message.action) {
                case 'getState':
                    const data = await chrome.storage.local.get(['isActive', 'allowedSite', 'currentTask', 'timerEndTime']);
                    sendResponse(data);
                    break;
                
                case 'setState':
                    await chrome.storage.local.set(message.data);
                    // Notify all tabs about state change
                    this.notifyAllTabs(message.data);
                    sendResponse({ success: true });
                    break;
                
                case 'notifyTabs':
                    // Broadcast message to all tabs
                    this.notifyAllTabs(message.data);
                    sendResponse({ success: true });
                    break;
                
                case 'startTimer':
                    this.startTimer(message.timerEndTime);
                    sendResponse({ success: true });
                    break;
                
                case 'stopTimer':
                    this.stopTimer();
                    sendResponse({ success: true });
                    break;
            }
        } catch (error) {
            console.error('Error handling message:', error);
            sendResponse({ error: error.message });
        }
        
        // Keep the message channel open for async response
        return true;
    }

    async notifyAllTabs(data) {
        try {
            const tabs = await chrome.tabs.query({});
            
            // Get full current state to send
            const currentData = await chrome.storage.local.get(['isActive', 'allowedSite', 'currentTask', 'timerEndTime']);
            const fullData = { ...currentData, ...data };
            
            for (const tab of tabs) {
                // Skip special pages
                if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
                    continue;
                }
                
                try {
                    await chrome.tabs.sendMessage(tab.id, {
                        action: 'updateState',
                        isActive: fullData.isActive,
                        allowedSite: fullData.allowedSite,
                        currentTask: fullData.currentTask,
                        timerEndTime: fullData.timerEndTime
                    });
                } catch (error) {
                    // Tab might not be ready for messages, ignore
                    console.log(`Could not send message to tab ${tab.id}:`, error.message);
                }
            }
        } catch (error) {
            console.error('Error notifying tabs:', error);
        }
    }

    // Timer management methods
    startTimer(timerEndTime) {
        this.stopTimer(); // Clear any existing timer
        
        if (!timerEndTime) return;
        
        // Update badge immediately
        this.updateTimerBadge(timerEndTime);
        
        // Set interval to update badge every second
        this.timerInterval = setInterval(() => {
            this.updateTimerBadge(timerEndTime);
        }, 1000);
    }
    
    stopTimer() {
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
            this.timerInterval = null;
        }
        
        // Clear badge
        chrome.action.setBadgeText({ text: '' });
    }
    
    async updateTimerBadge(timerEndTime) {
        try {
            const now = Date.now();
            const remainingTime = Math.max(0, timerEndTime - now);
            
            if (remainingTime <= 0) {
                // Timer finished
                chrome.action.setBadgeText({ text: '0:00' });
                chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
                this.stopTimer();
                
                // Optionally show notification or auto-stop focus mode
                await this.handleTimerExpired();
                return;
            }
            
            // Calculate remaining time
            const totalSeconds = Math.floor(remainingTime / 1000);
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            
            // Format badge text (keep it short)
            let badgeText;
            if (hours > 0) {
                badgeText = `${hours}h${minutes}m`;
            } else if (minutes > 0) {
                badgeText = `${minutes}:${seconds.toString().padStart(2, '0')}`;
            } else {
                badgeText = `0:${seconds.toString().padStart(2, '0')}`;
            }
            
            chrome.action.setBadgeText({ text: badgeText });
            chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
            
        } catch (error) {
            console.error('Error updating timer badge:', error);
        }
    }
    
    async handleTimerExpired() {
        try {
            // Timer expired - could auto-stop focus mode or just show notification
            // For now, we'll just keep focus mode active but show timer is done
            console.log('Timer expired - focus session complete!');
        } catch (error) {
            console.error('Error handling timer expiration:', error);
        }
    }

    // Utility method to get domain from URL
    getDomainFromUrl(url) {
        try {
            return new URL(url).hostname;
        } catch (error) {
            return '';
        }
    }
}

// Initialize the background script
new FocusGuardBackground();
