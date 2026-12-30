const mongoose = require("mongoose");

const tripSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      index: true,
      default: "guest",
    },
    title: {
      type: String,
      required: [true, "Trip title is required"],
      trim: true,
    },
    description: String,

    // Trip details
    destination: {
      city: {
        type: String,
        required: true,
      },
      country: {
        type: String,
        required: true,
      },
      coordinates: {
        lat: Number,
        lng: Number,
      },
    },

    // Trip preferences
    preferences: {
      budget: {
        min: Number,
        max: Number,
        currency: {
          type: String,
          default: "USD",
        },
      },
      duration: {
        type: Number, // in days
        required: true,
      },
      travelStyle: {
        type: String,
        enum: ["budget", "luxury", "adventure", "relaxation", "cultural"],
        default: "budget",
      },
      groupSize: {
        type: Number,
        default: 1,
      },
      interests: [
        {
          type: String,
          enum: [
            "culture",
            "nature",
            "food",
            "adventure",
            "relaxation",
            "shopping",
            "history",
            "nightlife",
          ],
        },
      ],
      accommodation: {
        type: String,
        enum: ["hotel", "hostel", "apartment", "resort"],
        default: "hotel",
      },
      transport: [
        {
          type: String,
          enum: ["flight", "train", "bus", "car", "walking"],
        },
      ],
    },

    // Planning mode metadata ('general' | 'personalized'; legacy 'baseline'/'research' supported)
    generationMode: {
      type: String,
      enum: ["general", "personalized", "baseline", "research"],
      default: "general",
    },

    // Immutable snapshot of the original AI-generated itinerary days
    originalItinerary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Separate snapshot saved explicitly when user clicks "Finalise Itinerary"
    finalItinerary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    isFinalized: {
      type: Boolean,
      default: false,
    },
    finalizedAt: {
      type: Date,
      default: null,
    },

    // Separate record of explicitly confirmed visits (QR scan is optional)
    actualVisits: [
      {
        placeName: String,
        siteId: String,
        visitStatus: {
          type: String,
          enum: ["visited", "partially_visited", "skipped", "not_visited", "cancelled", "different_from_planned"],
          default: "visited",
        },
        verificationSource: {
          type: String,
          enum: ["user_confirmed", "post_trip_review", "qr_scan", "unconfirmed"],
          default: "user_confirmed",
        },
        origin: {
          type: String,
          enum: ["ai_planned", "user_added", "replaced", "unplanned"],
          default: "ai_planned",
        },
        reason: String,
        rating: Number,
        visitedAt: { type: Date, default: Date.now },
      },
    ],

    // History of user customisations (add, remove, replace, reorder, edit)
    modificationHistory: [
      {
        action: {
          type: String,
          enum: ["add", "remove", "replace", "reorder", "edit"],
        },
        day: Number,
        originalName: String,
        newName: String,
        reason: String,
        timestamp: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // AI-generated itinerary
    itinerary: {
      generatedBy: {
        type: String,
        default: "AI",
      },
      generatedAt: {
        type: Date,
        default: Date.now,
      },
      days: [
        {
          day: Number,
          date: Date,
          title: String, // AI-generated title for the day
          theme: String, // Theme/description of the day
          activities: [
            {
              time: String,
              activity: String,
              location: {
                name: String,
                address: String,
                coordinates: {
                  lat: Number,
                  lng: Number,
                },
              },
              duration: Number, // in hours
              cost: {
                amount: Number,
                currency: String,
              },
              description: String,
              type: {
                type: String,
                enum: [
                  "attraction",
                  "restaurant",
                  "transport",
                  "accommodation",
                  "activity",
                ],
              },
            },
          ],
          totalCost: {
            amount: Number,
            currency: String,
          },
        },
      ],
      totalCost: {
        amount: Number,
        currency: String,
      },
      summary: String,
    },



    // Trip status
    status: {
      type: String,
      enum: ["draft", "upcoming", "ongoing", "completed", "cancelled"],
      default: "draft",
    },

    // Trip dates
    startDate: Date,
    endDate: Date,

    // Additional information
    notes: String,
    isPublic: {
      type: Boolean,
      default: false,
    },
    tags: [String],

    // AI suggestions and recommendations
    recommendations: {
      weather: {
        forecast: String,
        bestTime: String,
      },
      localTips: [String],
      mustSee: [String],
      budgetTips: [String],
      safetyTips: [String],
    },
  },
  {
    timestamps: true,
  }
);

// Index for efficient queries
tripSchema.index({ status: 1 });
tripSchema.index({ "destination.city": 1, "destination.country": 1 });
tripSchema.index({ startDate: 1, endDate: 1 });

// Virtual for trip duration
tripSchema.virtual("tripDuration").get(function () {
  if (this.startDate && this.endDate) {
    const diffTime = Math.abs(this.endDate - this.startDate);
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }
  return this.preferences.duration;
});

// Virtual for days until trip
tripSchema.virtual("daysUntilTrip").get(function () {
  if (this.startDate) {
    const now = new Date();
    const diffTime = this.startDate - now;
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }
  return null;
});

// Method to calculate total cost
tripSchema.methods.calculateTotalCost = function () {
  if (this.itinerary.days && this.itinerary.days.length > 0) {
    const total = this.itinerary.days.reduce((sum, day) => {
      return sum + (day.totalCost?.amount || 0);
    }, 0);
    this.itinerary.totalCost = {
      amount: total,
      currency: this.preferences.budget.currency || "USD",
    };
  }
  return this.save();
};



// Method to update trip status
tripSchema.methods.updateStatus = function (newStatus) {
  this.status = newStatus;

  // Auto-update status based on dates
  if (newStatus === "upcoming" && this.startDate) {
    const now = new Date();
    if (now >= this.startDate && now <= this.endDate) {
      this.status = "ongoing";
    } else if (now > this.endDate) {
      this.status = "completed";
    }
  }

  return this.save();
};

// Pre-save middleware to calculate total cost
tripSchema.pre("save", function (next) {
  if (this.isModified("itinerary.days")) {
    this.calculateTotalCost();
  }
  next();
});

module.exports = mongoose.model("Trip", tripSchema);
